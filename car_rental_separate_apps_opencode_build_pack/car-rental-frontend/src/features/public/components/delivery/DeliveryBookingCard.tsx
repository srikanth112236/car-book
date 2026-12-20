import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Lock,
  MapPin,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import {
  formatDateTimeIst,
  formatDeliveryMoney,
  summarizeTrackingToken,
} from '../../lib/delivery-booking';
import type { DeliveryBookingResult } from '../../types/delivery';

function StatusPill({ status }: { status: string }) {
  const normalized = String(status || '').toLowerCase();
  const tone =
    normalized === 'booked' || normalized === 'searching_rider'
      ? 'border-[#cfe0d9] bg-[#edf4f1] text-[#0f5e4f]'
      : normalized === 'failed' || normalized === 'cancelled_by_customer' || normalized === 'cancelled_by_rider'
        ? 'border-amber-200 bg-amber-50 text-amber-900'
        : 'border-[#e2dcd0] bg-[#fbf9f4] text-[#3d4944]';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] ${tone}`}>
      <Truck size={11} aria-hidden /> {status}
    </span>
  );
}

export interface DeliveryBookingCardProps {
  booking: DeliveryBookingResult;
  title?: string;
  subtitle?: string;
  badgeLabel?: string;
  testId?: string;
  onTrackHere?: () => void;
  onNewBooking?: () => void;
  contactPhone?: string;
}

/**
 * Booking confirmation / lookup status card (Chunk 2.9). Shows verified
 * server fields only — job refs, total, honest payment disclosure, OTP
 * requirement flags and the tracking link without fabricating rider/location
 * data before the tracking service exists.
 */
export function DeliveryBookingCard({
  booking,
  title = 'Delivery booked',
  subtitle = 'Your booking is confirmed. Next we find a nearby rider for pickup.',
  badgeLabel = 'Booking confirmed',
  testId = 'delivery-booking-card',
  onTrackHere,
  onNewBooking,
  contactPhone,
}: DeliveryBookingCardProps) {
  const [copied, setCopied] = useState(false);
  const payment = booking.payment ?? {};
  const disclosure =
    booking.paymentDisclosure ||
    payment.disclosure ||
    'Payment status is reported by the delivery service. No live charge is claimed beyond that status.';
  const isDevNoop = Boolean(payment.devMode && !payment.live);
  const trackingUrl = booking.trackingUrl || '';
  const trackingToken = booking.trackingToken || '';

  const copyTracking = async () => {
    if (!trackingUrl) return;
    try {
      await navigator.clipboard?.writeText(trackingUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section
      aria-labelledby="delivery-booking-card-title"
      data-testid={testId}
      className="overflow-hidden rounded-[28px] border border-[#cfe0d9] bg-[#fffdf9] shadow-[0_28px_70px_-48px_rgba(18,32,28,0.55)]"
    >
      <div className="relative overflow-hidden bg-[linear-gradient(135deg,#0a241f_0%,#10342d_58%,#0c2936_100%)] px-5 py-5 text-white sm:px-6">
        <div aria-hidden className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full border border-white/10" />
        <div aria-hidden className="pointer-events-none absolute -right-4 -top-10 h-32 w-32 rounded-full border border-white/10" />
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#bfe3d7]">
              <CheckCircle2 size={12} aria-hidden /> {badgeLabel}
            </span>
            <h2 id="delivery-booking-card-title" className="mk-display mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              {title}
            </h2>
            <p className="mt-1 max-w-lg text-xs leading-relaxed text-[#b7d2c9]">{subtitle}</p>
          </div>
          <StatusPill status={booking.status} />
        </div>
        <div className="relative mt-4 flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9fc2b8]">Booking reference</div>
            <div className="mk-display mt-0.5 text-lg font-bold tracking-wide text-white" data-testid="delivery-booking-reference">
              {booking.jobNumber}
            </div>
            <div className="mt-0.5 text-[10px] text-[#9fc2b8]">Job ID {booking.jobId}</div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9fc2b8]">Total</div>
            <div className="mk-display text-2xl font-bold text-white" data-testid="delivery-booking-total">
              {formatDeliveryMoney(booking.total)}
            </div>
            <div className="mt-0.5 text-[10px] text-[#9fc2b8]">
              {booking.createdAt ? `Booked ${formatDateTimeIst(booking.createdAt)} IST` : 'Confirmed just now'}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        <div
          role="note"
          data-testid="delivery-payment-disclosure"
          className={`rounded-2xl border p-3.5 text-xs leading-relaxed ${
            isDevNoop
              ? 'border-amber-200 bg-amber-50/70 text-amber-900'
              : 'border-[#d5e4dd] bg-[#eef5f2] text-[#255a4d]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold">
              <ShieldCheck size={14} aria-hidden />
              Payment status: {booking.paymentStatus}
            </span>
            <span className="rounded-full border border-current/20 bg-white/60 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em]">
              {isDevNoop ? 'Dev no-op — no real charge' : payment.live ? 'Live gateway — webhook confirms capture' : 'Adapter disclosure'}
            </span>
          </div>
          <p className="mt-1.5">{disclosure}</p>
          {payment.intentId ? (
            <p className="mt-1.5 text-[10px] opacity-80">
              Provider: {payment.provider || 'adapter'} · Intent {payment.intentId}
              {payment.providerOrderId ? ` · Order ${payment.providerOrderId}` : ''}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
              <ShieldCheck size={12} aria-hidden /> Handover OTPs
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#3d4944] ring-1 ring-[#e5dfd3]">
                Pickup OTP {booking.pickupOtpRequired ? 'required' : 'not required'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#3d4944] ring-1 ring-[#e5dfd3]">
                Drop OTP {booking.dropOtpRequired ? 'required' : 'not required'}
              </span>
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-[#8b948f]">
              OTP values are never shown on this page; share them only with your assigned rider at handover.
            </p>
          </div>
          <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
              <FileText size={12} aria-hidden /> Quote &amp; status
            </div>
            <ul className="mt-2 space-y-1 text-[11px] text-[#3d4944]">
              <li className="flex items-center justify-between gap-2">
                <span>Quote reference</span>
                <span className="font-semibold text-[#12201c]">{booking.quoteId}</span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span>Booking status</span>
                <span className="font-semibold text-[#12201c]">{booking.status}</span>
              </li>
              {contactPhone ? (
                <li className="flex items-center justify-between gap-2">
                  <span>Lookup phone</span>
                  <span className="font-semibold text-[#12201c]">{contactPhone}</span>
                </li>
              ) : null}
            </ul>
          </div>
        </div>

        <div className="rounded-2xl border border-[#d5e4dd] bg-[#eef5f2] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
              <MapPin size={12} aria-hidden /> Tracking link
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#5d6a65]">
              <Lock size={10} aria-hidden /> Job-scoped · expiring · revocable
            </span>
          </div>
          {trackingUrl ? (
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
              <a
                href={trackingUrl}
                target="_blank"
                rel="noreferrer"
                data-testid="delivery-tracking-link"
                className="mk-tap inline-flex min-w-0 flex-1 items-center gap-1.5 break-all rounded-xl border border-[#b9d3c9] bg-white px-3 py-2 text-[11px] font-semibold text-[#0f5e4f] underline decoration-[#9ac7b9] underline-offset-2 hover:border-[#0f5e4f]"
              >
                <ExternalLink size={12} aria-hidden className="shrink-0" />
                <span className="min-w-0 truncate">{trackingUrl}</span>
              </a>
              <button
                type="button"
                onClick={copyTracking}
                className="mk-tap inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-[#b9d3c9] bg-white px-3 py-1.5 text-[11px] font-bold text-[#0f5e4f]"
              >
                {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                {copied ? 'Copied' : 'Copy link'}
              </button>
            </div>
          ) : (
            <p className="mt-2 text-[11px] text-[#5d6a65]">Tracking link not returned by the booking service.</p>
          )}
          <p className="mt-2 text-[10px] leading-relaxed text-[#5d6a65]">
            {trackingToken ? `Token ${summarizeTrackingToken(trackingToken)} · ` : ''}
            Share this link only with people who should see the delivery status.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {onTrackHere ? (
              <button
                type="button"
                onClick={onTrackHere}
                className="mk-tap inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#0f5e4f] px-3 py-1.5 text-[11px] font-bold text-white"
              >
                <Clock size={12} aria-hidden /> Check status / track booking
              </button>
            ) : null}
            {trackingToken ? (
              <Link
                to={`/delivery/track/${encodeURIComponent(trackingToken)}`}
                className="mk-tap inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#b9d3c9] bg-white px-3 py-1.5 text-[11px] font-bold text-[#0f5e4f]"
              >
                Open tracking page <ArrowRight size={12} aria-hidden />
              </Link>
            ) : null}
            {onNewBooking ? (
              <button
                type="button"
                onClick={onNewBooking}
                className="mk-tap inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-bold text-[#3d4944]"
              >
                Book another delivery
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

export function DeliveryBookingOverlay() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Confirming your delivery booking"
      data-testid="delivery-booking-overlay"
      className="mk-root fixed inset-0 z-[210] flex items-center justify-center bg-[#061915]/90 px-4 text-white backdrop-blur-md"
    >
      <div className="w-full max-w-md rounded-[26px] border border-white/15 bg-[#0b2420]/95 p-6 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-white text-[#0f5e4f]">
          <Truck size={24} aria-hidden className="animate-bounce" />
        </div>
        <h2 className="mk-display mt-4 text-xl font-bold">Confirming your delivery booking…</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[#b7d2c9]">
          Locking your quote, creating the payment intent and reserving the booking. Do not close this page.
        </p>
        <div className="mt-4 flex items-center justify-center gap-2 text-[11px] font-semibold text-[#bfe3d7]">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#7fd1b9]" />
          Secure idempotent request in progress
        </div>
      </div>
    </div>
  );
}

export function DeliverySideNote({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5 text-[11px] leading-relaxed text-[#5d6a65]">{children}</div>;
}
