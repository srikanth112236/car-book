import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Camera, LifeBuoy, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import { RiderApiError, newRiderIdempotencyKey, riderAppApi } from '../api/rider-app.api';
import { riderAvailabilityApi } from '../api/rider-availability.api';
import { RiderAvailabilityPanel } from '../components/RiderAvailabilityPanel';
import { RiderGpsStatusPanel } from '../components/RiderGpsStatusPanel';
import { getRiderGeo } from '../lib/rider-geo';
import {
  getOrCreateRiderDeviceId,
  readRiderToken,
  type RiderMeView,
} from '../lib/rider-app-view';
import type { RiderAvailabilityStateView } from '../lib/rider-availability-view';
import { RIDER_PUSH_DISCLOSURE, ensureRiderPushSubscription } from '../lib/rider-push';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Shift update failed. Please retry.';
}

export function RiderShiftPage() {
  const [token] = useState(() => readRiderToken());
  const [me, setMe] = useState<RiderMeView | null>(null);
  const [state, setState] = useState<RiderAvailabilityStateView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [challengeNonce, setChallengeNonce] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pushEnrollment, setPushEnrollment] = useState<{
    status: 'idle' | 'enabled' | 'unavailable';
    message?: string;
  }>({ status: 'idle' });

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const nextMe = await riderAppApi.getMe(token);
      setMe(nextMe);
      setState((prev) => ({
        ...(prev ?? {}),
        status: nextMe.availabilityStatus ?? prev?.status ?? 'OFFLINE',
      }));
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

  const runAction = async (action: () => Promise<string | void>) => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const availabilityAction = (kind: 'online' | 'pause' | 'offline') =>
    runAction(async () => {
      let geo: { lat: number; lng: number } | undefined;
      let accuracyM: number | undefined;
      if (kind === 'online') {
        const reading = await getRiderGeo();
        geo = reading.geo;
        accuracyM = reading.accuracyM;
      }
      const body = { ...(geo ? { geo, accuracyM } : {}), ...(kind === 'pause' ? { reason: 'rider_pause' } : {}) };
      const key = newRiderIdempotencyKey(`rider-avail-${kind}`);
      const result =
        kind === 'online'
          ? await riderAvailabilityApi.goOnline(token, body, key)
          : kind === 'pause'
            ? await riderAvailabilityApi.pause(token, body, key)
            : await riderAvailabilityApi.goOffline(token, body, key);
      setState(result as RiderAvailabilityStateView);
      return `Shift updated: ${result?.status ?? kind}`;
    });

  const startSelfie = () =>
    runAction(async () => {
      const deviceId = getOrCreateRiderDeviceId();
      const result = await riderAppApi.verifySelfie(
        token,
        { selfieReference: `selfie:${deviceId}:${Date.now()}`, deviceId },
        newRiderIdempotencyKey('rider-selfie-start'),
      );
      if (result.verified) {
        setChallengeNonce(null);
        return 'Shift selfie verified.';
      }
      if (result.challengeNonce) {
        setChallengeNonce(result.challengeNonce);
        return 'Liveness challenge created. Complete the selfie check with the new capture.';
      }
      throw new RiderApiError(400, `Selfie check failed (${result.reasonCode || 'try again'})`, result.reasonCode);
    });

  const completeSelfie = () =>
    runAction(async () => {
      const deviceId = getOrCreateRiderDeviceId();
      const result = await riderAppApi.verifySelfie(
        token,
        {
          selfieReference: `selfie:${deviceId}:${Date.now()}`,
          deviceId,
          ...(challengeNonce ? { challengeNonce } : {}),
        },
        newRiderIdempotencyKey('rider-selfie-complete'),
      );
      if (!result.verified) {
        throw new RiderApiError(
          400,
          `Selfie check failed (${result.reasonCode || 'try again'})`,
          result.reasonCode,
        );
      }
      setChallengeNonce(null);
      return 'Shift selfie verified. You can go online once the checklist passes.';
    });

  const raiseSos = () =>
    runAction(async () => {
      const reading = await getRiderGeo();
      const ack = await riderAppApi.raiseSos(
        token,
        { geo: reading.geo, accuracyM: reading.accuracyM, note: 'SOS raised from rider app' },
        newRiderIdempotencyKey('rider-sos'),
      );
      return `SOS alert raised (${ack.id || 'sent'}). Stay on this screen; support has your live location.`;
    });

  const registerDevice = () =>
    runAction(async () => {
      const deviceId = getOrCreateRiderDeviceId();
      let pushSubscription: string | undefined;
      let pushFailure = '';
      try {
        const subscription = await ensureRiderPushSubscription();
        pushSubscription = subscription.subscriptionJson;
      } catch (err) {
        pushFailure = err instanceof Error && err.message ? err.message : 'Browser push could not be enabled.';
      }
      const ack = await riderAppApi.registerDevice(
        token,
        {
          deviceId,
          platform: 'pwa',
          appVersion: '1.0.0-pwa',
          ...(pushSubscription ? { pushSubscription } : {}),
        },
        newRiderIdempotencyKey('rider-device'),
      );
      setPushEnrollment(
        pushSubscription
          ? { status: 'enabled' }
          : { status: 'unavailable', message: pushFailure },
      );
      const base = ack.message || 'Device registered for notifications.';
      return pushSubscription
        ? `${base} Browser push notifications enabled.`
        : `${base} Browser push not enabled: ${pushFailure}`;
    });

  return (
    <div data-testid="rider-shift-page" className="space-y-4">
      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
              Shift
            </p>
            <h1 className="mt-0.5 text-lg font-extrabold">Shift, selfie &amp; safety</h1>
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
            data-testid="rider-shift-error"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            data-testid="rider-shift-notice"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
          >
            <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{notice}</span>
          </p>
        ) : null}

        <div className="mt-4">
          <RiderAvailabilityPanel
            me={me as any}
            state={state}
            nowMs={Date.now()}
            busy={busy || loading}
            error={null}
            onGoOnline={() => void availabilityAction('online')}
            onPause={() => void availabilityAction('pause')}
            onGoOffline={() => void availabilityAction('offline')}
            onRefresh={() => void load()}
          />
        </div>
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <Camera size={15} aria-hidden /> Shift-start selfie check
        </h2>
        <p className="mt-1 text-xs text-[#6c655c]">
          A recent verified selfie is required before going online. Raw selfie references are sent to the
          verification provider; no capture is stored in the rider app.
        </p>
        {me?.shiftSelfieVerified && me?.shiftSelfieExpiresAt ? (
          <p data-testid="rider-selfie-verified" className="mt-2 text-xs font-semibold text-[#1f6b3a]">
            Selfie verified · valid until {new Date(me.shiftSelfieExpiresAt).toLocaleTimeString('en-IN')}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="rider-selfie-start"
            disabled={busy}
            onClick={() => void startSelfie()}
            className="rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Start selfie check
          </button>
          {challengeNonce ? (
            <button
              type="button"
              data-testid="rider-selfie-complete"
              disabled={busy}
              onClick={() => void completeSelfie()}
              className="rounded-xl border border-[#1f6b3a] px-3 py-2 text-xs font-bold text-[#1f6b3a] disabled:opacity-45"
            >
              Complete liveness capture
            </button>
          ) : null}
        </div>
        {challengeNonce ? (
          <p data-testid="rider-selfie-challenge" className="mt-2 text-[11px] text-[#7a5714]">
            Liveness challenge pending ({challengeNonce.slice(0, 8)}…). Complete the capture to finish.
          </p>
        ) : null}
      </section>

      <section className="rounded-2xl border border-[#e6c9c4] bg-[#fbeeeb] p-4 shadow-sm">
        <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#8a2f25]">
          <LifeBuoy size={15} aria-hidden /> Emergency SOS
        </h2>
        <p className="mt-1 text-xs text-[#8a2f25]">
          Raises a priority alert with your live location shared to the ops desk for 30 minutes.
        </p>
        <button
          type="button"
          data-testid="rider-sos-button"
          disabled={busy}
          onClick={() => void raiseSos()}
          className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#8a2f25] px-4 py-2 text-xs font-bold text-white disabled:opacity-45"
        >
          <ShieldCheck size={14} aria-hidden />
          Raise SOS with my location
        </button>
      </section>

      <RiderGpsStatusPanel
        token={token ?? undefined}
        online={['ONLINE', 'BUSY', 'IDLE'].includes(String(state?.status ?? '').toUpperCase())}
        activeJob={String(state?.status ?? '').toUpperCase() === 'BUSY'}
      />

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <Smartphone size={15} aria-hidden /> Notifications device
        </h2>
        <p className="mt-1 text-xs text-[#6c655c]">
          Registers this browser/PWA as a rider device so offers and reminders can be pushed when supported.
        </p>
        <p data-testid="rider-push-disclosure" className="mt-2 text-[11px] leading-relaxed text-[#6c655c]">
          {RIDER_PUSH_DISCLOSURE}
        </p>
        <p
          data-testid="rider-push-status"
          data-push-status={pushEnrollment.status}
          className={`mt-2 text-[11px] font-semibold ${
            pushEnrollment.status === 'enabled'
              ? 'text-[#1f6b3a]'
              : pushEnrollment.status === 'unavailable'
                ? 'text-[#8a2f25]'
                : 'text-[#6c655c]'
          }`}
        >
          {pushEnrollment.status === 'enabled'
            ? 'Browser push notifications enabled on this device.'
            : pushEnrollment.status === 'unavailable'
              ? `Browser push not enabled: ${pushEnrollment.message || 'permission or configuration missing.'}`
              : 'Browser push not enabled yet. Register this device to subscribe.'}
        </p>
        <button
          type="button"
          data-testid="rider-register-device"
          disabled={busy}
          onClick={() => void registerDevice()}
          className="mt-3 rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs font-bold text-[#4a453d] disabled:opacity-45"
        >
          Register this device
        </button>
      </section>
    </div>
  );
}
