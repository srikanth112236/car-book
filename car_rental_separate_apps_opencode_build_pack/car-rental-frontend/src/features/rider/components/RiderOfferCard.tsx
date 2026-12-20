import { useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, MapPin, Package, ShieldAlert, Wallet } from 'lucide-react';
import {
  DECLINE_REASON_LABELS,
  formatInr,
  formatKm,
  isOfferExpired,
  offerExpiryLabel,
  offerRemainingSeconds,
  type RiderOfferView,
} from '../lib/rider-job-flow-view';

export interface RiderOfferCardProps {
  offer: RiderOfferView;
  nowMs?: number;
  busy?: boolean;
  onAccept?: (offerId: string) => void;
  onDecline?: (offerId: string, reason: string) => void;
}

const DECLINE_ORDER = ['too_far', 'vehicle_issue', 'personal', 'fare_too_low', 'unsafe_item', 'other'];

/**
 * Full upfront rider offer card (Chunk 5.8). Shows only the safe area/km/
 * earnings/payment card before acceptance; accept/decline disable honestly at
 * expiry. Full address and contact details are revealed only in the active job.
 */
export function RiderOfferCard({ offer, nowMs = Date.now(), busy = false, onAccept, onDecline }: RiderOfferCardProps) {
  const [declineReason, setDeclineReason] = useState('too_far');
  const expired = isOfferExpired(offer.expiresAt, nowMs);
  const remaining = offerRemainingSeconds(offer.expiresAt, nowMs);
  const disabled = busy || expired;

  return (
    <section
      data-testid="rider-offer-card"
      data-offer-id={offer.offerId}
      data-expired={expired ? 'true' : 'false'}
      data-remaining-sec={remaining}
      aria-label={`Delivery offer: ${offer.pickupArea} to ${offer.dropArea}`}
      className="rounded-2xl border border-[#e5e2dc] bg-white p-4 text-sm text-[#1f1f1f] shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
            New delivery offer
          </p>
          <h3 className="mt-1 text-base font-bold">
            {offer.pickupArea} <span aria-hidden>→</span> {offer.dropArea}
          </h3>
        </div>
        <span
          data-testid="rider-offer-countdown"
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${
            expired
              ? 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]'
              : 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
          }`}
        >
          <Clock size={13} aria-hidden />
          {offerExpiryLabel(offer.expiresAt, nowMs)}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Road distance</p>
          <p data-testid="rider-offer-distance" className="mt-0.5 flex items-center gap-1 font-bold">
            <MapPin size={13} aria-hidden />
            {formatKm(offer.distanceKm, offer.roadDistanceApproximate)}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Weight</p>
          <p data-testid="rider-offer-weight" className="mt-0.5 flex items-center gap-1 font-bold">
            <Package size={13} aria-hidden />
            {Number.isFinite(Number(offer.weightKg)) ? `${Number(offer.weightKg)} kg` : '—'}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Item</p>
          <p data-testid="rider-offer-item" className="mt-0.5 font-bold">
            {offer.itemType}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Payment</p>
          <p data-testid="rider-offer-payment" className="mt-0.5 font-bold">
            {offer.paymentMode === 'prepaid' ? 'Prepaid' : offer.paymentMode}
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Customer fare</p>
          <p data-testid="rider-offer-fare" className="mt-0.5 font-bold">
            {formatInr(offer.fare)}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#837b6f]">Your net earnings</p>
          <p data-testid="rider-offer-earnings" className="mt-0.5 flex items-center gap-1 text-base font-bold text-[#1f6b3a]">
            <Wallet size={14} aria-hidden />
            {formatInr(offer.earnings)}
          </p>
        </div>
      </div>

      <p className="mt-3 flex items-start gap-1.5 text-xs text-[#6c655c]">
        <ShieldAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
        Full pickup/drop address and customer contact unlock after you accept. OTP is required at pickup and drop.
      </p>

      <fieldset className="mt-4">
        <legend className="text-xs font-semibold text-[#555]">Decline reason</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {DECLINE_ORDER.map((reason) => (
            <label
              key={reason}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${
                declineReason === reason
                  ? 'border-[#8a2f25] bg-[#fbeeeb] font-bold text-[#8a2f25]'
                  : 'border-[#e5e2dc] text-[#555]'
              }`}
            >
              <input
                type="radio"
                name={`decline-${offer.offerId}`}
                value={reason}
                checked={declineReason === reason}
                onChange={() => setDeclineReason(reason)}
                disabled={disabled}
                className="sr-only"
              />
              {DECLINE_REASON_LABELS[reason] ?? reason}
            </label>
          ))}
        </div>
      </fieldset>

      {expired ? (
        <p
          role="status"
          data-testid="rider-offer-expired"
          className="mt-3 flex items-center gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs font-semibold text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden />
          This offer expired. Wait for the next dispatch or refresh.
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="rider-offer-accept"
          disabled={disabled}
          onClick={() => onAccept?.(offer.offerId)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1f6b3a] px-4 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-45"
        >
          <CheckCircle2 size={14} aria-hidden />
          Accept offer
        </button>
        <button
          type="button"
          data-testid="rider-offer-decline"
          disabled={disabled}
          onClick={() => onDecline?.(offer.offerId, declineReason)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#e5e2dc] px-4 py-2 text-xs font-bold text-[#4a453d] disabled:cursor-not-allowed disabled:opacity-45"
        >
          Decline
        </button>
      </div>
    </section>
  );
}
