import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  LifeBuoy,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderAppApi,
} from '../api/rider-app.api';
// RiderApiError re-exported from rider-app.api.
import { getRiderGeo } from '../lib/rider-geo';
import { readRiderToken, type RiderMeView } from '../lib/rider-app-view';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not complete the support action.';
}

export function RiderSupportPage() {
  const [token] = useState(() => readRiderToken());
  const [me, setMe] = useState<RiderMeView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    riderAppApi
      .getMe(token)
      .then((next) => setMe(next))
      .catch(() => undefined);
  }, [token]);

  const raiseSos = async () => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const reading = await getRiderGeo();
      const ack = await riderAppApi.raiseSos(
        token,
        { geo: reading.geo, accuracyM: reading.accuracyM, note: 'SOS raised from support screen' },
        newRiderIdempotencyKey('rider-sos-support'),
      );
      setNotice(
        `SOS alert raised (${ack.id || 'sent'}). Support has your live location for 30 minutes.`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="rider-support-page" className="space-y-4">
      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
          Support
        </p>
        <h1 className="mt-0.5 flex items-center gap-1.5 text-lg font-extrabold">
          <LifeBuoy size={17} aria-hidden /> Safety &amp; support
        </h1>
        <p className="mt-1 text-xs text-[#6c655c]">
          Use emergency SOS for immediate danger or an accident. Support reviews SOS and penalty appeals
          inside the ops console; keep proof photos and job IDs ready.
        </p>

        {error ? (
          <p
            role="alert"
            data-testid="rider-support-error"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            data-testid="rider-support-notice"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
          >
            <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{notice}</span>
          </p>
        ) : null}

        <button
          type="button"
          data-testid="rider-support-sos"
          disabled={busy}
          onClick={() => void raiseSos()}
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#8a2f25] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
        >
          <ShieldCheck size={14} aria-hidden />
          Raise SOS with live location
        </button>
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm text-xs">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <ShieldAlert size={15} aria-hidden /> Safety basics
        </h2>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-[#555]">
          <li>Verify the parcel seal and item category at pickup; flag prohibited, oversized or unsafe items with photos before pickup.</li>
          <li>Share the handover OTP only with the customer at pickup/drop; never share your login OTP with anyone.</li>
          <li>If a customer is unreachable, use the fail/RTO flow in the active job instead of cancelling outside the app.</li>
          <li>In an emergency, raise SOS and follow operator instructions; your live location is shared for 30 minutes.</li>
        </ul>
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm text-xs">
        <h2 className="text-sm font-bold">Helpful screens</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Link to="/rider/documents" className="rounded-xl border border-[#e5e2dc] p-3 hover:bg-[#faf9f6]">
            <p className="flex items-center gap-1 font-bold">
              <FileText size={14} aria-hidden /> Documents &amp; expiry reminders
            </p>
            <p className="mt-1 text-[#6c655c]">
              {me?.documentsExpireAt
                ? `Next document expiry: ${new Date(me.documentsExpireAt).toLocaleDateString('en-IN')}`
                : 'Upload/renew KYC and vehicle documents.'}
            </p>
          </Link>
          <Link to="/rider/earnings" className="rounded-xl border border-[#e5e2dc] p-3 hover:bg-[#faf9f6]">
            <p className="font-bold">Penalties &amp; appeals</p>
            <p className="mt-1 text-[#6c655c]">
              Review penalties and file an appeal with evidence from the earnings screen.
            </p>
          </Link>
          <Link to="/rider/shift" className="rounded-xl border border-[#e5e2dc] p-3 hover:bg-[#faf9f6]">
            <p className="font-bold">Shift selfie &amp; SOS</p>
            <p className="mt-1 text-[#6c655c]">
              Start the shift selfie check before going online; SOS works from there too.
            </p>
          </Link>
          <div className="rounded-xl border border-[#e5e2dc] p-3">
            <p className="flex items-center gap-1 font-bold">
              <Smartphone size={14} aria-hidden /> Rider PWA
            </p>
            <p className="mt-1 text-[#6c655c]">
              Install this app from the browser menu for full-screen use; cached screens open offline and
              queued actions retry when you reconnect.
            </p>
            <p className="mt-1 text-[10px] text-[#837b6f]">
              Signed in as {me?.fullName || me?.phoneMasked || 'rider'}
              {me?.emergencyContactName
                ? ` · Emergency contact: ${me.emergencyContactName}${me.emergencyContactPhoneMasked ? ` (${me.emergencyContactPhoneMasked})` : ''}`
                : ''}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
