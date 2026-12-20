import { useCallback, useEffect, useState } from 'react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderRidesApi,
} from '../api/rider-rides.api';
import {
  buildRideDevMapPreview,
  canArriveDrop,
  canArrivePickup,
  canCancelRide,
  canVerifyDrop,
  canVerifyPickup,
  formatPaise,
  resolveRideDevGeo,
  rideStatusLabel,
  validateRideCancelReason,
  validateRideOtp,
  type RideOfferView,
  type RideView,
} from '../lib/rider-rides-view';

const RIDER_TOKEN_KEY = 'wh-rider-access-token';

function readToken(): string {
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

function browserGeo(): Promise<{ lat: number; lng: number; accuracyM?: number; source: string }> {
  const dev = resolveRideDevGeo(import.meta.env as any);
  if (dev) return Promise.resolve({ ...dev, source: 'dev-provider' });
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Device location is unavailable. Enable location permission or configure the dev geo provider.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = Number(position.coords.latitude);
        const lng = Number(position.coords.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          reject(new Error('Device location was invalid. Refresh GPS and retry.'));
          return;
        }
        resolve({
          lat,
          lng,
          accuracyM: Math.max(0, Math.round(Number(position.coords.accuracy) || 0)),
          source: 'browser-geolocation',
        });
      },
      (geoError) => reject(new Error(geoError?.message || 'Unable to read device location.')),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
    );
  });
}

/**
 * Local Rides driver-mode skeleton page (Phase 2.6): offers + active ride trip
 * actions using the rider bearer token. Uses a mocked/dev map preview
 * (coordinates only) and browser geolocation or `VITE_RIDES_DEV_*` dev geo.
 */
export function RiderRideModePage() {
  const [token, setToken] = useState('');
  const [offers, setOffers] = useState<RideOfferView[]>([]);
  const [activeRide, setActiveRide] = useState<RideView | null>(null);
  const [otp, setOtp] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setToken(readToken());
  }, []);

  const load = useCallback(async (authToken: string) => {
    if (!authToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [nextOffers, nextRide] = await Promise.all([
        riderRidesApi.listOffers(authToken),
        riderRidesApi.getActiveRide(authToken),
      ]);
      setOffers(Array.isArray(nextOffers) ? nextOffers : []);
      setActiveRide(nextRide);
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
    setNotice(null);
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

  const onAccept = (offer: RideOfferView) =>
    runAction(async () => {
      const result = await riderRidesApi.acceptOffer(
        token,
        offer.offerId,
        newRiderIdempotencyKey('ride-offer-accept'),
      );
      return `Offer accepted for ${result.rideId}. Lease valid until ${new Date(result.leaseExpiresAt).toLocaleTimeString()}.`;
    });

  const onDecline = (offer: RideOfferView, reasonCode: string) =>
    runAction(async () => {
      await riderRidesApi.declineOffer(
        token,
        offer.offerId,
        reasonCode,
        newRiderIdempotencyKey('ride-offer-decline'),
      );
      return 'Ride offer declined.';
    });

  const onArrive = (stage: 'pickup' | 'drop') =>
    runAction(async () => {
      if (!activeRide) throw new Error('No active ride.');
      const geo = await browserGeo();
      const body = {
        lat: geo.lat,
        lng: geo.lng,
        ...(geo.accuracyM !== undefined ? { accuracyM: geo.accuracyM } : {}),
        capturedAt: new Date().toISOString(),
      };
      const key = newRiderIdempotencyKey(`ride-arrive-${stage}`);
      const ack =
        stage === 'pickup'
          ? await riderRidesApi.arrivePickup(token, activeRide.rideId, body, key)
          : await riderRidesApi.arriveDrop(token, activeRide.rideId, body, key);
      return `${ack.message || `Arrived at ${stage}`} (${geo.source})`;
    });

  const onVerify = (stage: 'pickup' | 'drop') =>
    runAction(async () => {
      if (!activeRide) throw new Error('No active ride.');
      if (!validateRideOtp(otp)) throw new Error('Enter the 4-6 digit OTP.');
      const key = newRiderIdempotencyKey(`ride-${stage}-verify`);
      const result =
        stage === 'pickup'
          ? await riderRidesApi.pickupVerify(token, activeRide.rideId, { otp: otp.trim() }, key)
          : await riderRidesApi.dropVerify(token, activeRide.rideId, { otp: otp.trim() }, key);
      setOtp('');
      return stage === 'pickup' ? 'Pickup verified — ride started.' : `Drop verified — ${rideStatusLabel(result.status)}.`;
    });

  const onCancel = () =>
    runAction(async () => {
      if (!activeRide) throw new Error('No active ride.');
      if (!validateRideCancelReason(cancelReason)) throw new Error('Enter a cancellation reason (2-64 chars).');
      await riderRidesApi.cancelRide(
        token,
        activeRide.rideId,
        { reasonCode: cancelReason.trim() },
        newRiderIdempotencyKey('ride-cancel'),
      );
      setCancelReason('');
      return 'Ride cancelled.';
    });

  const preview = activeRide ? buildRideDevMapPreview(activeRide) : null;

  return (
    <section data-testid="rider-ride-mode-page" className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#837b6f]">WheelHouse Rider</p>
          <h1 className="text-lg font-bold">Ride mode</h1>
        </div>
        <button
          type="button"
          data-testid="rider-ride-refresh"
          disabled={!token || busy || loading}
          onClick={() => token && void load(token)}
          className="rounded-xl border border-[#e5e2dc] bg-white px-3 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
        >
          Refresh
        </button>
      </header>

      {!token ? (
        <p data-testid="rider-ride-token-missing" className="rounded-2xl border border-[#f0d9a6] bg-[#fbf3e1] p-4 text-sm text-[#7a5714]">
          Rider sign-in required. Open this page from the rider app after rider OTP login.
        </p>
      ) : null}
      {token && loading ? <p className="text-xs font-semibold text-[#837b6f]">Loading ride offers and active ride…</p> : null}
      {error ? (
        <p role="alert" data-testid="rider-ride-error" className="rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" data-testid="rider-ride-notice" className="rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]">
          {notice}
        </p>
      ) : null}

      {token && !loading && offers.length > 0 ? (
        <div data-testid="rider-ride-offers" className="space-y-2">
          <h2 className="text-sm font-bold">Active ride offers</h2>
          {offers.map((offer) => (
            <article key={offer.offerId} data-testid={`rider-ride-offer-${offer.offerId}`} className="rounded-2xl border border-[#e5e2dc] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold">{offer.vehicleClass} · {offer.pickupAreaLabel || 'Pickup'} → {offer.dropAreaLabel || 'Drop'}</div>
                <span className="text-sm font-bold text-[#1f6b3a]">{formatPaise(offer.netEarningsPaise)} net</span>
              </div>
              <div className="mt-1 text-xs text-[#837b6f]">
                {offer.roadKm ?? 0} km · {offer.estimatedDurationMin ?? 0} min · {offer.paymentMode}
                {offer.pickupDistanceKm !== undefined ? ` · ${offer.pickupDistanceKm} km pickup (approx)` : ''}
                {` · expires ${new Date(offer.expiresAt).toLocaleTimeString()}`}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onAccept(offer)}
                  className="rounded-xl bg-[#1f6b3a] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-45"
                >
                  Accept
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onDecline(offer, 'too_far')}
                  className="rounded-xl border border-[#e5e2dc] px-3 py-1.5 text-xs font-semibold disabled:opacity-45"
                >
                  Decline (too far)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onDecline(offer, 'other')}
                  className="rounded-xl border border-[#e5e2dc] px-3 py-1.5 text-xs font-semibold disabled:opacity-45"
                >
                  Decline (other)
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {token && !loading && !activeRide ? (
        <p data-testid="rider-ride-empty" className="text-sm text-[#837b6f]">No active ride right now.</p>
      ) : null}

      {token && activeRide ? (
        <div data-testid="rider-ride-active" className="space-y-3 rounded-2xl border border-[#e5e2dc] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs uppercase tracking-wide text-[#837b6f]">Active ride</div>
              <div className="font-bold">{activeRide.rideId} · {activeRide.vehicleClass}</div>
            </div>
            <span data-testid="rider-ride-status" className="rounded-full bg-[#eef4ff] px-3 py-1 text-xs font-semibold text-[#244a8f]">
              {rideStatusLabel(activeRide.status)}
            </span>
          </div>
          <div className="text-xs text-[#555]">
            {activeRide.pickup?.addressLabel || 'Pickup'} → {activeRide.drop?.addressLabel || 'Drop'} ·{' '}
            {activeRide.distanceKm ?? 0} km · fare {formatPaise(activeRide.fare?.totalChargePaise)}
          </div>

          {preview ? (
            <div data-testid="rider-dev-map-preview" className="rounded-xl border border-dashed border-[#cfc9be] bg-[#faf8f4] p-3 text-xs text-[#5c554a]">
              <div className="font-semibold">{preview.label}</div>
              <div className="mt-1">
                Pickup: {preview.pickup ? `${preview.pickup.lat.toFixed(5)}, ${preview.pickup.lng.toFixed(5)}` : 'unavailable'}
                {' · '}Drop: {preview.drop ? `${preview.drop.lat.toFixed(5)}, ${preview.drop.lng.toFixed(5)}` : 'unavailable'}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {canArrivePickup(activeRide) ? (
              <button type="button" data-testid="rider-ride-arrive-pickup" disabled={busy} onClick={() => void onArrive('pickup')} className="rounded-xl bg-[#1f6b3a] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-45">
                Arrive at pickup
              </button>
            ) : null}
            {canArriveDrop(activeRide) ? (
              <button type="button" data-testid="rider-ride-arrive-drop" disabled={busy} onClick={() => void onArrive('drop')} className="rounded-xl bg-[#1f6b3a] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-45">
                Arrive at drop
              </button>
            ) : null}
          </div>

          {canVerifyPickup(activeRide) || canVerifyDrop(activeRide) ? (
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs font-semibold">
                {canVerifyPickup(activeRide) ? 'Pickup OTP' : 'Drop OTP'}
                <input
                  data-testid="rider-ride-otp"
                  value={otp}
                  onChange={(event) => setOtp(event.target.value)}
                  inputMode="numeric"
                  maxLength={6}
                  className="mt-1 block w-32 rounded-xl border border-[#d9d3c7] px-3 py-1.5 text-sm"
                />
              </label>
              <button
                type="button"
                data-testid={canVerifyPickup(activeRide) ? 'rider-ride-verify-pickup' : 'rider-ride-verify-drop'}
                disabled={busy}
                onClick={() => void onVerify(canVerifyPickup(activeRide) ? 'pickup' : 'drop')}
                className="rounded-xl bg-[#1f6b3a] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-45"
              >
                Verify OTP
              </button>
            </div>
          ) : null}

          {canCancelRide(activeRide) ? (
            <div className="flex flex-wrap items-end gap-2 border-t border-[#eee] pt-3">
              <label className="text-xs font-semibold">
                Cancel reason
                <input
                  data-testid="rider-ride-cancel-reason"
                  value={cancelReason}
                  onChange={(event) => setCancelReason(event.target.value)}
                  maxLength={64}
                  className="mt-1 block w-52 rounded-xl border border-[#d9d3c7] px-3 py-1.5 text-sm"
                />
              </label>
              <button type="button" data-testid="rider-ride-cancel" disabled={busy} onClick={() => void onCancel()} className="rounded-xl border border-[#e6c9c4] px-3 py-1.5 text-xs font-semibold text-[#8a2f25] disabled:opacity-45">
                Cancel ride
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
