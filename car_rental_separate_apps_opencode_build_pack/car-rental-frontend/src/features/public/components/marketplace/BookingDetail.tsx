import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  Clock,
  Lock,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
  Star,
  UserRound,
  X,
} from 'lucide-react';
import type { MarketplaceBookingDetail } from '../../types/marketplace';
import { mkDateTime, mkMoney } from '@/lib/marketplace-money';
import { FxIndicativeNote } from './FxIndicativeNote';
import './marketplace.css';

const inr = (n: number) => mkMoney(n);

const STATUS_TONE: Record<string, string> = {
  Pending: 'bg-[#fff3dc] text-[#7a4c08] ring-[#ecd2a5]',
  Confirmed: 'bg-[#e7f1ed] text-[#0b4b40] ring-[#cfe0d9]',
  'Driver Assigned': 'bg-[#eef6fa] text-[#23607a] ring-[#cfe0e8]',
  'Driver Accepted': 'bg-[#eef6fa] text-[#23607a] ring-[#cfe0e8]',
  'Driver Arrived': 'bg-[#eef6fa] text-[#23607a] ring-[#cfe0e8]',
  'Ride Started': 'bg-[#e7f1ed] text-[#0b4b40] ring-[#cfe0d9]',
  'Ride In Progress': 'bg-[#e7f1ed] text-[#0b4b40] ring-[#cfe0d9]',
  Completed: 'bg-[#f1ede4] text-[#4b5752] ring-[#e2dcd0]',
  Cancelled: 'bg-[#fbe9e9] text-[#9a3b3b] ring-[#f0cfcf]',
  'No Show': 'bg-[#fbe9e9] text-[#9a3b3b] ring-[#f0cfcf]',
  Refunded: 'bg-[#f1ede4] text-[#4b5752] ring-[#e2dcd0]',
};

const TIER_LABEL: Record<string, string> = {
  free: 'Full refund',
  partial: 'Partial refund',
  none: 'Non-refundable',
};

function fmt(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return mkDateTime(d, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }, String(iso));
}

function timeLeft(ms: number): string {
  if (ms <= 0) return 'Expired';
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

/**
 * Shared marketplace booking detail (Phase 5) used by the public guest tracker,
 * the vendor/admin console and the customer portal. Contact details are
 * rendered only when the server marks `contactVisible` (booking confirmed).
 */
export function BookingDetailView({
  detail,
  onCancel,
  cancelBusy,
  error,
  message,
  actions,
  backLink,
  chat,
}: {
  detail: MarketplaceBookingDetail;
  onCancel?: () => void;
  cancelBusy?: boolean;
  error?: string;
  message?: string;
  actions?: ReactNode;
  backLink?: { to: string; label: string };
  chat?: ReactNode;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const status = detail.status;
  const pending = status === 'Pending';
  const acceptLeftMs = detail.acceptBy ? new Date(detail.acceptBy).getTime() - now : null;
  const expired = Boolean(detail.requestExpired || (pending && detail.mode === 'request' && acceptLeftMs !== null && acceptLeftMs <= 0));
  const preview = detail.cancellation?.preview;
  const policy = detail.cancellation?.policy;
  const item = detail.item;
  const contact = detail.contact;
  const tone = STATUS_TONE[status] || 'bg-[#f1ede4] text-[#4b5752] ring-[#e2dcd0]';

  return (
    <div className="mk-root mx-auto max-w-5xl px-4 pb-16 pt-6 sm:px-6" data-testid="booking-detail">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {backLink ? (
          <Link
            to={backLink.to}
            className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3.5 py-1.5 text-xs font-semibold text-[#0f5e4f] transition hover:border-[#0f5e4f]/40"
          >
            <ArrowLeft size={13} aria-hidden />
            {backLink.label}
          </Link>
        ) : (
          <span />
        )}
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">
          Booking · {detail.viewer === 'customer' ? 'Customer view' : detail.viewer === 'owner' ? 'Seller view' : 'Admin view'}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mk-display text-3xl font-bold tracking-[-0.03em] text-[#12201c]">{detail.bookingNumber}</h1>
            <span className={`rounded-full px-3 py-1 text-[11px] font-bold ring-1 ${tone}`}>{status}</span>
            <span className="rounded-full bg-[#f4f0e8] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#5d6a65]">
              {detail.mode === 'instant' ? 'Instant book' : 'Request booking'}
            </span>
            {detail.oneWay && (
              <span className="rounded-full bg-[#eef6fa] px-2.5 py-1 text-[10px] font-semibold text-[#23607a] ring-1 ring-[#cfe0e8]">
                One-way{detail.dropOff ? ` → ${detail.dropOff}` : ''}
              </span>
            )}
          </div>
          <div className="mt-1.5 text-xs text-[#77807b]">
            Booked {fmt(detail.createdAt)} · Scheduled {fmt(detail.scheduledAt)}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {pending && detail.mode === 'request' && detail.acceptBy && (
        <div
          data-testid="accept-countdown"
          className={`mt-4 flex flex-wrap items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-semibold ${
            expired ? 'border-[#f0cfcf] bg-[#fbe9e9] text-[#9a3b3b]' : 'border-[#ecd2a5] bg-[#fff8e9] text-[#7a4c08]'
          }`}
        >
          <Clock size={15} aria-hidden />
          {expired
            ? 'Request expired — the owner did not respond in time. Cancel this request and book again, or contact the seller.'
            : `Awaiting owner confirmation — accept within ${timeLeft(acceptLeftMs ?? 0)}`}
        </div>
      )}
      {status === 'Pending' && detail.instantBook === false && !detail.acceptBy && (
        <div className="mt-4 rounded-2xl border border-[#ecd2a5] bg-[#fff8e9] px-4 py-3 text-xs font-semibold text-[#7a4c08]">
          Awaiting owner confirmation.
        </div>
      )}

      {error && (
        <div role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="mt-4 rounded-2xl border border-[#cfe0d9] bg-[#eef5f2] px-4 py-3 text-xs font-semibold text-[#0b4b40]">
          {message}
        </div>
      )}

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)] lg:items-start">
        <div className="space-y-4">
          {/* Timeline */}
          <section className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5" aria-labelledby="booking-timeline-title">
            <h2 id="booking-timeline-title" className="mk-display text-lg font-bold tracking-tight text-[#12201c]">
              Booking status
            </h2>
            <ol className="mt-4 space-y-3" aria-label="Booking status timeline">
              {detail.timeline.map((step) => (
                <li key={step.key} data-step={step.key} data-state={step.state} className="flex items-start gap-3">
                  <span
                    aria-hidden
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                      step.state === 'done'
                        ? 'bg-[#0f5e4f] text-white'
                        : step.state === 'current'
                          ? 'bg-[#fff3dc] text-[#7a4c08] ring-2 ring-[#ecd2a5]'
                          : step.state === 'cancelled'
                            ? 'bg-[#fbe9e9] text-[#9a3b3b] ring-2 ring-[#f0cfcf]'
                            : 'bg-[#f4f0e8] text-[#9aa39f]'
                    }`}
                  >
                    {step.state === 'done' ? <Check size={12} /> : step.state === 'cancelled' ? <X size={12} /> : ''}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className={`text-sm font-semibold ${step.state === 'upcoming' || step.state === 'skipped' ? 'text-[#9aa39f]' : 'text-[#12201c]'}`}>
                      {step.label}
                    </div>
                    {step.at && <div className="text-[11px] text-[#77807b]">{fmt(step.at)}</div>}
                    {step.note && <div className="mt-0.5 text-[11px] font-medium text-[#9a3b3b]">{step.note}</div>}
                  </div>
                </li>
              ))}
            </ol>
          </section>

          {/* Item summary */}
          <section className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5" aria-labelledby="booking-item-title">
            <h2 id="booking-item-title" className="mk-display text-lg font-bold tracking-tight text-[#12201c]">
              {item?.kind === 'ride' ? 'One-way ride' : 'Vehicle'}
            </h2>
            {item ? (
              <div className="mt-2">
                <div className="text-sm font-bold text-[#12201c]">{item.title}</div>
                {item.kind === 'ride' ? (
                  <div className="mt-1 text-xs font-semibold text-[#0f5e4f]">
                    {item.route?.start} → {item.route?.end} · departs {fmt(item.departureAt)}
                  </div>
                ) : (
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-[#5d6a65]">
                    <MapPin size={13} aria-hidden className="text-[#0f5e4f]" />
                    {[item.area, item.city].filter(Boolean).join(', ') || 'Pickup location on request'}
                  </div>
                )}
                {item.kind === 'listing' && (
                  <Link
                    to={`/marketplace/${item.id}`}
                    className="mk-tap mt-3 inline-flex items-center gap-1 rounded-full border border-[#e2dcd0] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0f5e4f] hover:border-[#0f5e4f]/40"
                  >
                    View listing
                  </Link>
                )}
              </div>
            ) : (
              <p className="mt-1 text-xs text-[#77807b]">Item details are no longer available.</p>
            )}
            <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
              <div className="rounded-xl border border-[#ebe5da] bg-[#fbf9f4] px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">Pickup</div>
                <div className="mt-0.5 font-semibold text-[#12201c]">{fmt(detail.scheduledAt)}</div>
              </div>
              <div className="rounded-xl border border-[#ebe5da] bg-[#fbf9f4] px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">Operator</div>
                <div className="mt-0.5 flex items-center gap-1 font-semibold text-[#12201c]">
                  {detail.seller.displayName || 'Marketplace seller'}
                  <BadgeCheck size={12} aria-hidden className="text-[#0f5e4f]" />
                </div>
              </div>
              <div className="rounded-xl border border-[#ebe5da] bg-[#fbf9f4] px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">Booking mode</div>
                <div className="mt-0.5 font-semibold text-[#12201c]">
                  {detail.mode === 'instant' ? 'Instant confirmation' : 'Owner confirmation'}
                </div>
              </div>
            </div>
          </section>

          {/* Contact reveal */}
          <section className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5" aria-labelledby="booking-contact-title">
            <div className="flex items-center justify-between gap-2">
              <h2 id="booking-contact-title" className="mk-display text-lg font-bold tracking-tight text-[#12201c]">
                Driver &amp; operator details
              </h2>
              {!detail.contactVisible && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#f4f0e8] px-2.5 py-1 text-[10px] font-bold text-[#6c746f]">
                  <Lock size={11} aria-hidden /> Locked until confirmed
                </span>
              )}
            </div>
            {detail.contactVisible && contact ? (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="booking-contact" data-contact-visible="true">
                <div className="rounded-2xl border border-[#d7e6e0] bg-[#eef5f2] p-4">
                  <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.12em] text-[#5d7a72]">
                    <Star size={12} aria-hidden className="fill-[#d99a2b] text-[#d99a2b]" /> Operator
                  </div>
                  <div className="mt-1 text-sm font-bold text-[#12201c]">{contact.seller.displayName || detail.seller.displayName}</div>
                  {contact.seller.contactName && <div className="text-[11px] text-[#5d6a65]">{contact.seller.contactName}</div>}
                  <div className="mt-2 space-y-1.5 text-xs">
                    {contact.seller.phone && (
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={`tel:${contact.seller.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1 font-semibold text-[#0f5e4f] hover:underline">
                          <Phone size={12} aria-hidden /> {contact.seller.phone}
                        </a>
                        <a
                          href={`https://wa.me/${contact.seller.phone.replace(/\D/g, '')}`}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="Chat with operator on WhatsApp"
                          className="inline-flex items-center gap-1 rounded-full border border-[#cfe0d9] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#0f5e4f]"
                        >
                          <MessageCircle size={11} aria-hidden /> WhatsApp
                        </a>
                      </div>
                    )}
                    {contact.seller.email && <div className="text-[#5d6a65]">{contact.seller.email}</div>}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] p-4">
                  <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">
                    <UserRound size={12} aria-hidden /> Driver
                  </div>
                  {contact.driver ? (
                    <>
                      <div className="mt-1 text-sm font-bold text-[#12201c]">{contact.driver.name || 'Driver'}</div>
                      {contact.driver.phone && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                          <a href={`tel:${contact.driver.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1 font-semibold text-[#0f5e4f] hover:underline">
                            <Phone size={12} aria-hidden /> {contact.driver.phone}
                          </a>
                          <a
                            href={`https://wa.me/${contact.driver.phone.replace(/\D/g, '')}`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="Chat with driver on WhatsApp"
                            className="inline-flex items-center gap-1 rounded-full border border-[#cfe0d9] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#0f5e4f]"
                          >
                            <MessageCircle size={11} aria-hidden /> WhatsApp
                          </a>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="mt-1 text-xs text-[#77807b]">No driver assigned yet. The operator will share driver details before pickup.</div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-3 flex items-start gap-3 rounded-2xl border border-dashed border-[#d8d2c5] bg-[#fbf9f4] px-4 py-3.5" data-testid="booking-contact" data-contact-visible="false">
                <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#6c746f] ring-1 ring-[#e5dfd3]">
                  <Lock size={16} />
                </span>
                <div className="text-xs leading-relaxed text-[#5d6a65]">
                  <div className="font-bold text-[#12201c]">Contact details are hidden for now</div>
                  {detail.contactNote || 'Driver and seller contact details are revealed once the booking is confirmed.'}
                </div>
              </div>
            )}
          </section>

          {chat}
        </div>

        {/* Right rail: price, cancellation */}
        <aside className="space-y-4 lg:sticky lg:top-24">
          <section className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5" aria-labelledby="booking-price-title">
            <h2 id="booking-price-title" className="mk-display text-lg font-bold tracking-tight text-[#12201c]">
              Price breakdown
            </h2>
            <ul className="mt-3 space-y-1.5 text-xs text-[#5d6a65]">
              {detail.pricing.lineItems.length > 0 ? (
                detail.pricing.lineItems.map((line, index) => (
                  <li key={`${line.label}-${index}`} className="flex justify-between gap-2">
                    <span>{line.label}</span>
                    <span className="font-semibold text-[#25332e]">{inr(line.amount)}</span>
                  </li>
                ))
              ) : (
                <li className="flex justify-between gap-2">
                  <span>Booking subtotal</span>
                  <span className="font-semibold text-[#25332e]">{inr(detail.pricing.subtotal)}</span>
                </li>
              )}
              <li className="flex justify-between gap-2">
                <span>GST</span>
                <span className="font-semibold text-[#25332e]">{inr(detail.pricing.tax)}</span>
              </li>
              <li className="mk-display flex justify-between gap-2 border-t border-[#e2dcd0] pt-2.5 text-lg font-bold text-[#12201c]">
                <span>Total</span>
                <span data-testid="booking-total">{inr(detail.pricing.total)}</span>
              </li>
              {detail.pricing.deposit > 0 && (
                <li className="flex justify-between gap-2 text-[#77807b]">
                  <span>Refundable deposit</span>
                  <span>{inr(detail.pricing.deposit)}</span>
                </li>
              )}
            </ul>
            <p className="mt-3 text-[10px] leading-relaxed text-[#8b948f]">
              No payment is taken on the marketplace. The operator arranges payment and handover after confirmation.
            </p>
            <FxIndicativeNote className="mt-2" />
          </section>

          <section className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5" aria-labelledby="booking-cancel-title">
            <h2 id="booking-cancel-title" className="mk-display text-lg font-bold tracking-tight text-[#12201c]">
              Cancellation
            </h2>
            {policy && (
              <div className="mt-2 text-xs leading-relaxed text-[#5d6a65]">
                Free cancellation until <span className="font-bold text-[#12201c]">{policy.freeHours}h</span> before pickup; then{' '}
                <span className="font-bold text-[#12201c]">{policy.partialPct}%</span> refund until{' '}
                <span className="font-bold text-[#12201c]">{policy.partialHours}h</span> before.
              </div>
            )}
            {detail.cancellation.canCancel && preview && (
              <div className="mt-3 rounded-2xl border border-[#e9e3d8] bg-[#fbf9f4] p-3.5 text-xs" data-testid="cancellation-preview">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">If you cancel now</div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="font-semibold text-[#12201c]">{TIER_LABEL[preview.tier] || preview.tier}</span>
                  <span className="mk-display text-lg font-bold text-[#0f5e4f]">{inr(preview.refundAmount)}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-[#77807b]">
                  {preview.refundPct}% refund · {inr(preview.retainedAmount)} retained by the operator
                </div>
              </div>
            )}
            {detail.cancellation.reason && !detail.cancellation.canCancel && (
              <div className="mt-3 rounded-xl border border-[#f0cfcf] bg-[#fbe9e9] px-3 py-2 text-[11px] text-[#9a3b3b]">
                {detail.cancellation.reason}
              </div>
            )}
            {detail.cancellation.canCancel && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                disabled={cancelBusy}
                className="mk-tap mt-3 w-full rounded-xl border border-[#f0cfcf] bg-white px-4 py-2.5 text-xs font-bold text-[#9a3b3b] transition hover:bg-[#fbe9e9] disabled:opacity-50"
              >
                {cancelBusy ? 'Cancelling...' : 'Cancel booking'}
              </button>
            )}
          </section>

          <div className="flex items-start gap-2 rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] px-3.5 py-3 text-[10px] leading-relaxed text-[#5d6a65]">
            <ShieldCheck size={14} aria-hidden className="mt-0.5 shrink-0 text-[#0f5e4f]" />
            Booking verified by {detail.seller.displayName || 'the operator'} · keep your booking number for support.
          </div>
        </aside>
      </div>
    </div>
  );
}
