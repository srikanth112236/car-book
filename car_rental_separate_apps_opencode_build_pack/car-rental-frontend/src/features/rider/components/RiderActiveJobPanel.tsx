import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  MapPin,
  Package,
  RefreshCw,
  ShieldAlert,
  Truck,
  Wallet,
} from 'lucide-react';
import {
  FAIL_REASON_LABELS,
  RTO_REASON_LABELS,
  activeJobStep,
  activeTargetStage,
  canCompleteRto,
  canDeliverVerify,
  canMarkArrived,
  canPickupVerify,
  canReportFail,
  canStartRto,
  formatInr,
  formatKm,
  jobStatusLabel,
  parsePhotoRefs,
  riderNavigationUrl,
  validateProofForm,
  type RiderJobDetailView,
} from '../lib/rider-job-flow-view';

export interface RiderActiveJobPanelProps {
  job: RiderJobDetailView;
  nowMs?: number;
  busy?: boolean;
  error?: string | null;
  notice?: string | null;
  onRefresh?: () => void;
  onArrive?: (stage: 'pickup' | 'drop') => void;
  onPickupVerify?: (input: {
    otp: string;
    photoIds: string[];
    sealIntact?: boolean;
    note?: string;
  }) => void;
  onDeliverVerify?: (input: {
    otp: string;
    photoIds: string[];
    signatureId?: string;
    receiverName?: string;
    note?: string;
  }) => void;
  onFail?: (input: { reason: string; note?: string; photoIds?: string[] }) => void;
  onRto?: (input: { reason: string; note?: string; photoIds?: string[] }) => void;
}

const FAIL_REASONS = [
  'customer_unreachable',
  'wrong_address',
  'prohibited_item',
  'oversized_item',
  'unsafe_condition',
  'accident',
  'vehicle_breakdown',
  'other',
];
const RTO_REASONS = ['customer_unreachable', 'customer_refused', 'wrong_address', 'payment_failed', 'other'];
const PARCEL_ISSUE_REASONS = new Set(['prohibited_item', 'oversized_item', 'unsafe_condition']);

function telHref(phone?: string): string | undefined {
  const digits = String(phone ?? '').replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : undefined;
}

/**
 * Active job panel (Chunk 5.8): full pickup/drop details after acceptance,
 * navigation link, arrival action, pickup/drop OTP + photo proof forms, fail
 * and RTO hooks. All buttons are disabled while busy; no fake GPS or proof is
 * created client-side — the server verifies OTP and persists proof.
 */
export function RiderActiveJobPanel({
  job,
  busy = false,
  error,
  notice,
  onRefresh,
  onArrive,
  onPickupVerify,
  onDeliverVerify,
  onFail,
  onRto,
}: RiderActiveJobPanelProps) {
  const [otp, setOtp] = useState('');
  const [photosText, setPhotosText] = useState('');
  const [sealIntact, setSealIntact] = useState(true);
  const [signatureId, setSignatureId] = useState('');
  const [receiverName, setReceiverName] = useState('');
  const [note, setNote] = useState('');
  const [failReason, setFailReason] = useState('customer_unreachable');
  const [failNote, setFailNote] = useState('');
  const [failPhotosText, setFailPhotosText] = useState('');
  const [rtoReason, setRtoReason] = useState('customer_unreachable');
  const [rtoNote, setRtoNote] = useState('');
  const [rtoPhotosText, setRtoPhotosText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setOtp('');
    setPhotosText('');
    setSignatureId('');
    setReceiverName('');
    setNote('');
    setFormError(null);
  }, [job.jobId, job.status]);

  const step = activeJobStep(job.status);
  const targetStage = activeTargetStage(job);
  const navUrl = targetStage ? riderNavigationUrl(job, targetStage) : undefined;
  const targetAddress = targetStage === 'pickup' ? job.pickupAddress : targetStage === 'drop' ? job.dropAddress : undefined;

  const submitPickup = () => {
    const validation = validateProofForm({ otp, photoRefs: photosText, requireOtp: true, requirePhotos: true });
    if (validation) {
      setFormError(validation);
      return;
    }
    setFormError(null);
    onPickupVerify?.({
      otp: otp.trim(),
      photoIds: parsePhotoRefs(photosText),
      sealIntact,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  const submitDelivery = () => {
    const validation = validateProofForm({ otp, photoRefs: photosText, requireOtp: true, requirePhotos: true });
    if (validation) {
      setFormError(validation);
      return;
    }
    setFormError(null);
    onDeliverVerify?.({
      otp: otp.trim(),
      photoIds: parsePhotoRefs(photosText),
      ...(signatureId.trim() ? { signatureId: signatureId.trim() } : {}),
      ...(receiverName.trim() ? { receiverName: receiverName.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  const submitFail = () => {
    const photoIds = parsePhotoRefs(failPhotosText);
    if (PARCEL_ISSUE_REASONS.has(failReason) && photoIds.length === 0) {
      setFormError('Add at least one photo reference for prohibited, oversized or unsafe parcel issues.');
      return;
    }
    setFormError(null);
    onFail?.({
      reason: failReason,
      ...(failNote.trim() ? { note: failNote.trim() } : {}),
      ...(photoIds.length ? { photoIds } : {}),
    });
  };

  const submitRtoStart = () => {
    const photoIds = parsePhotoRefs(rtoPhotosText);
    setFormError(null);
    onRto?.({
      reason: rtoReason,
      ...(rtoNote.trim() ? { note: rtoNote.trim() } : {}),
      ...(photoIds.length ? { photoIds } : {}),
    });
  };

  const submitRtoComplete = () => {
    const photoIds = parsePhotoRefs(rtoPhotosText);
    if (photoIds.length === 0) {
      setFormError('Add at least one photo reference to complete the return-to-origin proof.');
      return;
    }
    setFormError(null);
    onRto?.({
      reason: rtoReason,
      ...(rtoNote.trim() ? { note: rtoNote.trim() } : {}),
      photoIds,
    });
  };

  return (
    <section
      data-testid="rider-active-job-panel"
      data-job-id={job.jobId}
      data-status={job.status}
      data-step={step.code}
      aria-label={`Active delivery job ${job.jobNumber}`}
      className="rounded-2xl border border-[#e5e2dc] bg-white p-4 text-sm text-[#1f1f1f] shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">Active job</p>
          <h3 className="mt-1 text-base font-bold">{job.jobNumber}</h3>
          <p data-testid="rider-job-status-label" className="mt-1 text-xs font-semibold text-[#555]">
            {jobStatusLabel(job.status)} - {step.label}
          </p>
        </div>
        {onRefresh ? (
          <button
            type="button"
            onClick={onRefresh}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-50"
          >
            <RefreshCw size={13} aria-hidden />
            Refresh
          </button>
        ) : null}
      </div>

      {notice ? (
        <p
          role="status"
          data-testid="rider-job-notice"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
        >
          <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{notice}</span>
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          data-testid="rider-job-error"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#837b6f]">Pickup</p>
          <p data-testid="rider-job-pickup-address" className="mt-1 font-semibold">
            {job.pickupAddress ?? 'Pickup address unavailable'}
          </p>
          {job.pickupContactName || job.pickupContactPhone ? (
            <p className="mt-1 text-xs text-[#555]">
              {job.pickupContactName ?? 'Customer'}
              {job.pickupContactPhone ? (
                <>
                  {' · '}
                  <a href={telHref(job.pickupContactPhone)} className="font-semibold underline">
                    {job.pickupContactPhone}
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
          {job.pickupVerifiedAt ? (
            <p className="mt-1 text-xs font-semibold text-[#1f6b3a]">
              Pickup verified {job.pickupVerifiedAt}
            </p>
          ) : null}
        </div>
        <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#837b6f]">Drop</p>
          <p data-testid="rider-job-drop-address" className="mt-1 font-semibold">
            {job.dropAddress ?? 'Drop address unavailable'}
          </p>
          {job.dropContactName || job.dropContactPhone ? (
            <p className="mt-1 text-xs text-[#555]">
              {job.dropContactName ?? 'Receiver'}
              {job.dropContactPhone ? (
                <>
                  {' · '}
                  <a href={telHref(job.dropContactPhone)} className="font-semibold underline">
                    {job.dropContactPhone}
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
          {job.dropVerifiedAt ? (
            <p className="mt-1 text-xs font-semibold text-[#1f6b3a]">
              Drop verified {job.dropVerifiedAt}
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3 sm:grid-cols-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Parcel</p>
          <p className="mt-0.5 font-bold">{job.itemCategory ?? 'Parcel'}</p>
          <p className="text-xs text-[#555]">{job.itemDescription ?? 'No description'}</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Weight</p>
          <p className="mt-0.5 flex items-center gap-1 font-bold">
            <Package size={13} aria-hidden />
            {job.weightKg !== undefined ? `${job.weightKg} kg` : '—'}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Road km</p>
          <p className="mt-0.5 flex items-center gap-1 font-bold">
            <MapPin size={13} aria-hidden />
            {formatKm(job.distanceKm)}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Earnings</p>
          <p className="mt-0.5 flex items-center gap-1 font-bold text-[#1f6b3a]">
            <Wallet size={13} aria-hidden />
            {formatInr(job.earnings)}
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#555]">
        <span>Payment: {job.paymentMode ?? 'prepaid'}</span>
        {job.total !== undefined ? <span>Total: {formatInr(job.total)}</span> : null}
        {job.vehicleClass ? <span>Vehicle class: {job.vehicleClass}</span> : null}
        {job.scheduledAt ? <span>Scheduled: {job.scheduledAt}</span> : null}
        {job.leaseExpiresAt ? <span>Lease valid until: {job.leaseExpiresAt}</span> : null}
        {job.declaredValue !== undefined ? <span>Declared value: {formatInr(job.declaredValue)}</span> : null}
        {job.fragile ? <span>Fragile</span> : null}
        {job.coldChain ? <span>Cold chain</span> : null}
        {job.loadingHelp ? <span>Loading help</span> : null}
      </div>
      {job.insuranceDisclosure ? (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-[#7a5714]">
          <ShieldAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
          {job.insuranceDisclosure}
        </p>
      ) : null}
      {job.paymentDisclosure ? (
        <p className="mt-1 text-xs text-[#6c655c]">{job.paymentDisclosure}</p>
      ) : null}

      {targetStage ? (
        <div className="mt-4 rounded-xl border border-[#c8d7ef] bg-[#eef4fc] p-3">
          <p className="text-xs font-bold text-[#274c7a]">
            {targetStage === 'pickup' ? 'Navigate to pickup' : 'Navigate to drop'}
          </p>
          <p className="mt-1 text-xs text-[#274c7a]">{targetAddress}</p>
          {navUrl ? (
            <a
              data-testid="rider-navigation-link"
              href={navUrl}
              className="mt-2 inline-flex items-center gap-1 rounded-xl bg-[#274c7a] px-3 py-1.5 text-xs font-bold text-white"
            >
              <Truck size={13} aria-hidden />
              Open navigation to {targetStage}
              <ArrowUpRight size={13} aria-hidden />
            </a>
          ) : (
            <p className="mt-2 text-xs text-[#8a2f25]">
              Navigation coordinates unavailable; use the full address above or contact support.
            </p>
          )}
        </div>
      ) : null}

      {formError ? (
        <p
          role="alert"
          data-testid="rider-job-form-error"
          className="mt-3 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          {formError}
        </p>
      ) : null}

      {canMarkArrived(job, 'pickup') ? (
        <div className="mt-4">
          <button
            type="button"
            data-testid="rider-mark-arrived-pickup"
            disabled={busy}
            onClick={() => onArrive?.('pickup')}
            className="rounded-xl bg-[#1f6b3a] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Mark arrived at pickup
          </button>
          <p className="mt-1 text-[11px] text-[#837b6f]">
            Location must be within 100 m of the pickup point.
          </p>
        </div>
      ) : null}

      {canMarkArrived(job, 'drop') ? (
        <div className="mt-4">
          <button
            type="button"
            data-testid="rider-mark-arrived-drop"
            disabled={busy}
            onClick={() => onArrive?.('drop')}
            className="rounded-xl bg-[#1f6b3a] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Mark arrived at drop
          </button>
          <p className="mt-1 text-[11px] text-[#837b6f]">
            Location must be within 100 m of the drop point.
          </p>
        </div>
      ) : null}

      {canPickupVerify(job) ? (
        <form
          data-testid="rider-pickup-form"
          className="mt-4 rounded-xl border border-[#e5e2dc] p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submitPickup();
          }}
        >
          <h4 className="text-sm font-bold">Pickup OTP and parcel photos</h4>
          {job.pickupOtpHint ? <p className="mt-1 text-xs text-[#6c655c]">{job.pickupOtpHint}</p> : null}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[#555]">
              Pickup OTP
              <input
                aria-label="Pickup OTP"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={otp}
                onChange={(event) => setOtp(event.target.value)}
                maxLength={6}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm font-semibold"
                placeholder="4-6 digit OTP"
              />
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Pickup photo references
              <input
                aria-label="Pickup photo references"
                value={photosText}
                onChange={(event) => setPhotosText(event.target.value)}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
                placeholder="e.g. photo_pickup_1, photo_pickup_2"
              />
            </label>
          </div>
          <label className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-[#555]">
            <input
              type="checkbox"
              checked={sealIntact}
              onChange={(event) => setSealIntact(event.target.checked)}
            />
            Parcel seal is intact
          </label>
          <label className="mt-2 block text-xs font-semibold text-[#555]">
            Pickup note (optional)
            <input
              aria-label="Pickup note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={300}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <button
            type="submit"
            data-testid="rider-pickup-submit"
            disabled={busy}
            className="mt-3 rounded-xl bg-[#1f6b3a] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Verify pickup OTP &amp; photos
          </button>
        </form>
      ) : null}

      {canDeliverVerify(job) ? (
        <form
          data-testid="rider-deliver-form"
          className="mt-4 rounded-xl border border-[#e5e2dc] p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submitDelivery();
          }}
        >
          <h4 className="text-sm font-bold">Drop OTP and delivery proof</h4>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[#555]">
              Drop OTP
              <input
                aria-label="Drop OTP"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={otp}
                onChange={(event) => setOtp(event.target.value)}
                maxLength={6}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm font-semibold"
                placeholder="4-6 digit OTP"
              />
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Delivery photo references
              <input
                aria-label="Delivery photo references"
                value={photosText}
                onChange={(event) => setPhotosText(event.target.value)}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
                placeholder="e.g. photo_drop_1"
              />
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Signature reference (optional)
              <input
                aria-label="Signature reference"
                value={signatureId}
                onChange={(event) => setSignatureId(event.target.value)}
                maxLength={300}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Receiver name (optional)
              <input
                aria-label="Receiver name"
                value={receiverName}
                onChange={(event) => setReceiverName(event.target.value)}
                maxLength={120}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
          </div>
          <label className="mt-2 block text-xs font-semibold text-[#555]">
            Delivery note (optional)
            <input
              aria-label="Delivery note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={300}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <button
            type="submit"
            data-testid="rider-deliver-submit"
            disabled={busy}
            className="mt-3 rounded-xl bg-[#1f6b3a] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Complete delivery
          </button>
        </form>
      ) : null}

      {canCompleteRto(job) ? (
        <form
          data-testid="rider-rto-complete-form"
          className="mt-4 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submitRtoComplete();
          }}
        >
          <h4 className="text-sm font-bold text-[#7a5714]">Complete return-to-origin with proof</h4>
          <label className="mt-2 block text-xs font-semibold text-[#555]">
            RTO proof photo references
            <input
              aria-label="RTO proof photo references"
              value={rtoPhotosText}
              onChange={(event) => setRtoPhotosText(event.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              placeholder="e.g. photo_rto_1"
            />
          </label>
          <label className="mt-2 block text-xs font-semibold text-[#555]">
            RTO note (optional)
            <input
              aria-label="RTO note"
              value={rtoNote}
              onChange={(event) => setRtoNote(event.target.value)}
              maxLength={500}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <button
            type="submit"
            data-testid="rider-rto-complete-submit"
            disabled={busy}
            className="mt-3 rounded-xl bg-[#7a5714] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Complete RTO with proof
          </button>
        </form>
      ) : null}

      {canStartRto(job) ? (
        <form
          data-testid="rider-rto-start-form"
          className="mt-4 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submitRtoStart();
          }}
        >
          <h4 className="text-sm font-bold text-[#7a5714]">Start return-to-origin</h4>
          <fieldset className="mt-2">
            <legend className="text-xs font-semibold text-[#555]">RTO reason</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {RTO_REASONS.map((reason) => (
                <label
                  key={reason}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${
                    rtoReason === reason ? 'border-[#7a5714] bg-[#f5e7c6] font-bold' : 'border-[#e5e2dc] bg-white'
                  }`}
                >
                  <input
                    type="radio"
                    name={`rto-start-${job.jobId}`}
                    value={reason}
                    checked={rtoReason === reason}
                    onChange={() => setRtoReason(reason)}
                    className="sr-only"
                  />
                  {RTO_REASON_LABELS[reason] ?? reason}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="mt-2 block text-xs font-semibold text-[#555]">
            RTO note (optional)
            <input
              aria-label="RTO start note"
              value={rtoNote}
              onChange={(event) => setRtoNote(event.target.value)}
              maxLength={500}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <button
            type="submit"
            data-testid="rider-rto-start-submit"
            disabled={busy}
            className="mt-3 rounded-xl bg-[#7a5714] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Start RTO
          </button>
        </form>
      ) : null}

      {canReportFail(job) ? (
        <form
          data-testid="rider-fail-form"
          className="mt-4 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submitFail();
          }}
        >
          <h4 className="text-sm font-bold text-[#8a2f25]">Report failure or parcel issue</h4>
          <fieldset className="mt-2">
            <legend className="text-xs font-semibold text-[#555]">Failure reason</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {FAIL_REASONS.map((reason) => (
                <label
                  key={reason}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${
                    failReason === reason ? 'border-[#8a2f25] bg-[#f6dcd6] font-bold' : 'border-[#e5e2dc] bg-white'
                  }`}
                >
                  <input
                    type="radio"
                    name={`fail-${job.jobId}`}
                    value={reason}
                    checked={failReason === reason}
                    onChange={() => setFailReason(reason)}
                    className="sr-only"
                  />
                  {FAIL_REASON_LABELS[reason] ?? reason}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[#555]">
              Failure photo references
              <input
                aria-label="Failure photo references"
                value={failPhotosText}
                onChange={(event) => setFailPhotosText(event.target.value)}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Failure note
              <input
                aria-label="Failure note"
                value={failNote}
                onChange={(event) => setFailNote(event.target.value)}
                maxLength={500}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
          </div>
          <button
            type="submit"
            data-testid="rider-fail-submit"
            disabled={busy}
            className="mt-3 rounded-xl bg-[#8a2f25] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Report failure / issue
          </button>
        </form>
      ) : null}

      {['delivered', 'rto_completed'].includes(job.status) ? (
        <p
          role="status"
          data-testid="rider-job-complete"
          className="mt-4 flex items-center gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
        >
          <CheckCircle2 size={14} aria-hidden />
          {job.status === 'delivered' ? 'Delivery completed and proof captured.' : 'Return-to-origin completed.'}
        </p>
      ) : null}
    </section>
  );
}
