import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderJobFlowApi,
} from '../api/rider-job-flow.api';
import { RiderActiveJobPanel } from '../components/RiderActiveJobPanel';
import { RiderCommunicationPanel } from '../components/RiderCommunicationPanel';
import { RiderOfferCard } from '../components/RiderOfferCard';
import type { RiderJobDetailView, RiderOfferView } from '../lib/rider-job-flow-view';

const RIDER_TOKEN_KEY = 'wh-rider-access-token';

function readRiderToken(): string {
  try {
    return String(window.localStorage.getItem(RIDER_TOKEN_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please retry.';
}

function readDeviceGeo(): Promise<{ geo: { lat: number; lng: number }; accuracyM: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Device location is unavailable. Enable location permission and retry.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = Number(position.coords.latitude);
        const lng = Number(position.coords.longitude);
        const accuracyM = Math.max(0, Math.round(Number(position.coords.accuracy) || 0));
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          reject(new Error('Device location was invalid. Refresh GPS and retry.'));
          return;
        }
        resolve({ geo: { lat, lng }, accuracyM });
      },
      (geoError) => {
        reject(
          new Error(
            geoError?.message ||
              'Unable to read device location. Enable location permission and retry.',
          ),
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
    );
  });
}

/**
 * Minimal rider offer/active-job page (Chunk 5.8). The full rider PWA shell,
 * auth screens and install flow arrive in Chunk 5.10; this page consumes the
 * rider-namespace API with a rider access token stored by that shell/tests in
 * `localStorage['wh-rider-access-token']`.
 */
export function RiderJobFlowPage() {
  const [token, setToken] = useState('');
  const [offers, setOffers] = useState<RiderOfferView[]>([]);
  const [activeJob, setActiveJob] = useState<RiderJobDetailView | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setToken(readRiderToken());
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async (authToken: string) => {
    if (!authToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [nextOffers, nextJob] = await Promise.all([
        riderJobFlowApi.listOffers(authToken),
        riderJobFlowApi.getActiveJob(authToken),
      ]);
      setOffers(Array.isArray(nextOffers) ? nextOffers : []);
      setActiveJob(nextJob);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    void load(token);
  }, [token, load]);

  const runAction = async (action: () => Promise<string | void>) => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await load(token);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onAccept = (offerId: string) =>
    runAction(async () => {
      const key = newRiderIdempotencyKey('rider-offer-accept');
      const result = await riderJobFlowApi.acceptOffer(token, offerId, key);
      return `Offer accepted. ${result.pickupOtpHint}`;
    });

  const onDecline = (offerId: string, reason: string) =>
    runAction(async () => {
      const key = newRiderIdempotencyKey('rider-offer-decline');
      await riderJobFlowApi.declineOffer(
        token,
        offerId,
        { reason: reason as any },
        key,
      );
      return 'Offer declined.';
    });

  const onArrive = (stage: 'pickup' | 'drop') =>
    runAction(async () => {
      if (!activeJob) throw new Error('No active job to update.');
      const geo = await readDeviceGeo();
      const key = newRiderIdempotencyKey(`rider-arrive-${stage}`);
      const ack =
        stage === 'pickup'
          ? await riderJobFlowApi.markArrivedPickup(token, activeJob.jobId, geo, key)
          : await riderJobFlowApi.markArrivedDrop(token, activeJob.jobId, geo, key);
      return ack.message || `Arrived at ${stage}.`;
    });

  return (
    <section
      data-testid="rider-job-flow-page"
      className="space-y-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#837b6f]">
            Kwiqdo Rider
          </p>
          <h1 className="text-lg font-bold">Offers &amp; active job</h1>
        </div>
        <button
          type="button"
          data-testid="rider-flow-refresh"
          disabled={!token || busy || loading}
          onClick={() => token && void load(token)}
          className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] bg-white px-3 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
        >
          <RefreshCw size={13} aria-hidden />
          Refresh
        </button>
      </header>

      {!token ? (
        <p
          data-testid="rider-token-missing"
          className="rounded-2xl border border-[#f0d9a6] bg-[#fbf3e1] p-4 text-sm text-[#7a5714]"
        >
          Rider sign-in required. Open this page from the rider app after rider OTP login.
        </p>
      ) : null}

      {token && loading ? (
        <p data-testid="rider-flow-loading" className="text-xs font-semibold text-[#837b6f]">
          Loading offers and active job…
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          data-testid="rider-page-error"
          className="flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}

      {notice ? (
        <p
          role="status"
          data-testid="rider-page-notice"
          className="flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
        >
          <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{notice}</span>
        </p>
      ) : null}

      {token && !loading && activeJob ? (
        <>
          <RiderActiveJobPanel
            job={activeJob}
            nowMs={nowMs}
            busy={busy}
            notice={null}
            onRefresh={() => void load(token)}
            onArrive={onArrive}
            onPickupVerify={(input) =>
              void runAction(async () => {
                const key = newRiderIdempotencyKey('rider-pickup-verify');
                const ack = await riderJobFlowApi.pickupVerify(token, activeJob.jobId, input, key);
                return ack.message || 'Pickup verified.';
              })
            }
            onDeliverVerify={(input) =>
              void runAction(async () => {
                const key = newRiderIdempotencyKey('rider-deliver-verify');
                const ack = await riderJobFlowApi.deliverVerify(token, activeJob.jobId, input, key);
                return ack.message || 'Delivery completed.';
              })
            }
            onFail={(input) =>
              void runAction(async () => {
                const key = newRiderIdempotencyKey('rider-job-fail');
                const ack = await riderJobFlowApi.failJob(token, activeJob.jobId, input as any, key);
                return ack.message || 'Failure recorded.';
              })
            }
            onRto={(input) =>
              void runAction(async () => {
                const key = newRiderIdempotencyKey('rider-job-rto');
                const ack = await riderJobFlowApi.submitRto(token, activeJob.jobId, input as any, key);
                return ack.message || 'RTO updated.';
              })
            }
          />
          <RiderCommunicationPanel
            key={activeJob.jobId}
            token={token}
            jobId={activeJob.jobId}
            jobStatus={activeJob.status}
          />
        </>
      ) : null}

      {token && !loading && !activeJob ? (
        <p
          data-testid="rider-no-active-job"
          className="rounded-2xl border border-[#e5e2dc] bg-white p-4 text-xs text-[#6c655c]"
        >
          No active job. Accept an offer below when one arrives.
        </p>
      ) : null}

      {token && !loading ? (
        <section aria-label="Open offers" className="space-y-3">
          <h2 className="text-sm font-bold">Open offers</h2>
          {offers.length === 0 ? (
            <p data-testid="rider-no-offers" className="text-xs text-[#6c655c]">
              No open offers right now. Keep the rider app online to receive dispatches.
            </p>
          ) : (
            offers.map((offer) => (
              <RiderOfferCard
                key={offer.offerId}
                offer={offer}
                nowMs={nowMs}
                busy={busy}
                onAccept={(offerId) => void onAccept(offerId)}
                onDecline={(offerId, reason) => void onDecline(offerId, reason)}
              />
            ))
          )}
        </section>
      ) : null}
    </section>
  );
}
