import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Smartphone } from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderAppApi,
} from '../api/rider-app.api';
import {
  getOrCreateRiderDeviceId,
  isValidRiderOtp,
  isValidRiderPhone,
  saveRiderSession,
  type RiderAuthSessionView,
  type RiderOtpRequestView,
} from '../lib/rider-app-view';

export interface RiderAuthScreenProps {
  onSession: (session: RiderAuthSessionView) => void;
}

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not complete rider sign-in. Please retry.';
}

/**
 * Rider phone OTP sign-in (Chunk 5.10). Uses the separate rider auth
 * namespace and stores the rider access/refresh tokens under `wh-rider-*`
 * localStorage keys (never staff cookies). No raw OTP is logged.
 */
export function RiderAuthScreen({ onSession }: RiderAuthScreenProps) {
  const [phone, setPhone] = useState('');
  const [channel, setChannel] = useState<'sms' | 'whatsapp'>('sms');
  const [otp, setOtp] = useState('');
  const [otpRequest, setOtpRequest] = useState<RiderOtpRequestView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const requestOtp = async () => {
    if (busy) return;
    if (!isValidRiderPhone(phone)) {
      setError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await riderAppApi.requestOtp({
        phone: phone.trim(),
        deviceId: getOrCreateRiderDeviceId(),
        channel,
      });
      setOtpRequest(result);
      setNotice(`OTP sent on ${result.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}. It expires at ${new Date(result.expiresAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async () => {
    if (busy) return;
    if (!isValidRiderPhone(phone)) {
      setError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (!isValidRiderOtp(otp)) {
      setError('Enter the 4-6 digit OTP.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await riderAppApi.verifyOtp(
        {
          phone: phone.trim(),
          otp: otp.trim(),
          deviceId: getOrCreateRiderDeviceId(),
          ...(otpRequest?.requestId ? { otpRequestId: otpRequest.requestId } : {}),
        },
        newRiderIdempotencyKey('rider-otp-verify'),
      );
      saveRiderSession(session);
      onSession(session);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main
      data-testid="rider-auth-screen"
      className="mx-auto flex min-h-screen max-w-md flex-col justify-center bg-[#f7f5f0] p-4 text-[#1f1f1f]"
    >
      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1f6b3a] text-white">
            <Smartphone size={18} aria-hidden />
          </span>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#837b6f]">
              WheelHouse Rider
            </p>
            <h1 className="text-lg font-bold">Sign in with phone OTP</h1>
          </div>
        </div>
        <p className="mt-3 text-xs text-[#6c655c]">
          Use your rider-registered mobile number. This device will be bound to your rider session.
        </p>

        <div className="mt-4 space-y-3">
          <label className="block text-xs font-semibold text-[#555]">
            Mobile number
            <input
              data-testid="rider-phone-input"
              aria-label="Rider mobile number"
              inputMode="numeric"
              autoComplete="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value.replace(/[^\d]/g, '').slice(0, 10))}
              placeholder="9876543210"
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2.5 text-sm font-semibold"
            />
          </label>
          <div className="flex gap-2" role="group" aria-label="OTP channel">
            {(['sms', 'whatsapp'] as const).map((option) => (
              <button
                key={option}
                type="button"
                data-testid={`rider-otp-channel-${option}`}
                onClick={() => setChannel(option)}
                aria-pressed={channel === option}
                className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold ${
                  channel === option
                    ? 'border-[#1f6b3a] bg-[#eef8f1] text-[#1f6b3a]'
                    : 'border-[#e5e2dc] bg-white text-[#555]'
                }`}
              >
                {option === 'sms' ? 'SMS' : 'WhatsApp'}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="rider-request-otp"
            disabled={busy}
            onClick={() => void requestOtp()}
            className="w-full rounded-xl bg-[#1f6b3a] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-45"
          >
            {otpRequest ? 'Resend OTP' : 'Send OTP'}
          </button>

          <label className="block text-xs font-semibold text-[#555]">
            OTP
            <input
              data-testid="rider-otp-input"
              aria-label="Rider OTP"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={otp}
              onChange={(event) => setOtp(event.target.value.replace(/[^\d]/g, '').slice(0, 6))}
              placeholder="4-6 digit code"
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2.5 text-center text-lg font-bold tracking-[0.3em]"
            />
          </label>
          <button
            type="button"
            data-testid="rider-verify-otp"
            disabled={busy}
            onClick={() => void verifyOtp()}
            className="w-full rounded-xl border border-[#1f6b3a] bg-white px-4 py-2.5 text-sm font-bold text-[#1f6b3a] disabled:opacity-45"
          >
            Verify OTP &amp; open rider app
          </button>
          <p className="text-[11px] text-[#837b6f]">
            Local/dev fixture OTP is configured by the backend; never share your OTP with anyone.
          </p>
        </div>

        {notice ? (
          <p
            role="status"
            data-testid="rider-auth-notice"
            className="mt-4 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
          >
            <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{notice}</span>
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            data-testid="rider-auth-error"
            className="mt-4 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs font-semibold text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
      </section>
    </main>
  );
}
