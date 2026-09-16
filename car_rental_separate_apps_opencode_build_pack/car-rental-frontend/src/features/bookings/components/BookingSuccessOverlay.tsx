import { useEffect, useState } from 'react';
import { downloadElementAsPdf } from '@/lib/pdf-utils';
import { Button } from '@/shared/components/ui/Button';
import type { Booking } from '@/features/bookings/types';

const COUNTDOWN_SECS = 5;

function inr(n: unknown) {
  return `₹${Number(n ?? 0).toLocaleString('en-IN')}`;
}

/** Post-booking success screen: 5s confirmation + basic invoice PDF + share, then redirect. */
export function BookingSuccessOverlay({
  booking,
  customerName,
  customerPhone,
  customerEmail,
  payable,
  onDone,
}: {
  booking: Booking;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  payable?: number;
  onDone: () => void;
}) {
  const [remaining, setRemaining] = useState(COUNTDOWN_SECS);
  const [paused, setPaused] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (paused) return;
    if (remaining <= 0) {
      onDone();
      return;
    }
    const t = setTimeout(() => setRemaining((r) => r - 1), 1000);
    return () => clearTimeout(t);
  }, [remaining, paused, onDone]);

  const snap = booking.pricingSnapshot;
  const trip = (booking.trip ?? {}) as Record<string, any>;
  const route = `${trip.pickup ?? '—'} → ${trip.drop ?? '—'}`;
  const when = booking.scheduledAt
    ? new Date(booking.scheduledAt).toLocaleString('en-IN')
    : 'As scheduled';
  const payTotal = payable ?? snap.total;

  const shareText = [
    `Booking ${booking.bookingNumber} confirmed!`,
    `Route: ${route}`,
    `When: ${when}`,
    `Total: ${inr(snap.total)} · Payable: ${inr(payTotal)}`,
    `Status: ${booking.status}`,
  ].join('\n');

  const downloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadElementAsPdf(
        'booking-invoice-pdf',
        `${booking.bookingNumber}-invoice.pdf`,
        `Booking invoice ${booking.bookingNumber}`,
      );
    } finally {
      setDownloading(false);
    }
  };

  const shareEmail = () => {
    const subject = encodeURIComponent(`Booking ${booking.bookingNumber} confirmed — invoice attached`);
    const body = encodeURIComponent(
      `${shareText}\n\nPlease find the booking invoice PDF downloaded from the confirmation screen attached.\n— WheelHouse Ops`,
    );
    window.location.href = `mailto:${customerEmail ?? ''}?subject=${subject}&body=${body}`;
  };

  const shareWhatsapp = () => {
    window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, '_blank', 'noopener');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Booking confirmed"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-ink/60 p-4"
      onClick={() => setPaused(true)}
    >
      <div className="w-full max-w-2xl space-y-4 rounded-2xl bg-surface p-5 shadow-card md:p-6">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ok text-xl font-black text-white"
          >
            ✓
          </span>
          <div className="min-w-0">
            <h2 className="text-xl font-black text-ink">Booking {booking.bookingNumber} confirmed!</h2>
            <p className="mt-0.5 text-sm text-ink-soft">
              {customerName ? `${customerName} · ` : ''}
              {route} · {when}
            </p>
            <p className="mt-1 text-xs text-ink-mute" aria-live="polite">
              {paused
                ? 'Auto-redirect paused — press “View booking” when ready.'
                : `Redirecting to booking in ${remaining}s… (click anywhere here to pause)`}
            </p>
            {!paused && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-ok transition-all duration-1000"
                  style={{ width: `${(remaining / COUNTDOWN_SECS) * 100}%` }}
                />
              </div>
            )}
          </div>
        </div>

        {/* Basic invoice (this exact block becomes the downloaded PDF) */}
        <div id="booking-invoice-pdf" className="rounded-lg border border-line bg-white p-5 text-slate-900">
          <div className="flex items-start justify-between border-b-2 border-slate-900 pb-3">
            <div>
              <p className="text-lg font-black">WheelHouse Ops — Car Rental</p>
              <p className="text-xs text-slate-500">Booking reference invoice (basic)</p>
            </div>
            <div className="text-right">
              <p className="font-mono text-sm font-bold">{booking.bookingNumber}</p>
              <p className="text-xs text-slate-500">{new Date().toLocaleDateString('en-IN')}</p>
              <p className="text-xs font-semibold">{booking.status}</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div>
              <p className="font-bold uppercase tracking-wide text-slate-500">Customer</p>
              <p className="font-semibold">{(booking.customer as any)?.name ?? customerName ?? '—'}</p>
              <p>{(booking.customer as any)?.phone ?? customerPhone ?? ''}</p>
              <p>{(booking.customer as any)?.email ?? customerEmail ?? ''}</p>
            </div>
            <div>
              <p className="font-bold uppercase tracking-wide text-slate-500">Trip</p>
              <p className="font-semibold">{route}</p>
              <p>{when}</p>
              <p>
                {(booking as any).vehicleCategory ?? ''}{' '}
                {(booking.vehicle as any)?.registrationNumber ?? ''}
              </p>
            </div>
          </div>
          <table className="mt-3 w-full text-xs">
            <tbody>
              {snap.lineItems.map((l, i) => (
                <tr key={i} className="border-t border-slate-100">
                  <td className="py-1 pr-2 text-slate-600">{l.label}</td>
                  <td className="py-1 text-right font-medium">{inr(l.amount)}</td>
                </tr>
              ))}
              <tr className="border-t border-slate-200">
                <td className="py-1 pr-2 text-slate-600">Subtotal</td>
                <td className="py-1 text-right font-medium">{inr(snap.subtotal)}</td>
              </tr>
              {snap.discount > 0 && (
                <tr>
                  <td className="py-1 pr-2 text-slate-600">Discount</td>
                  <td className="py-1 text-right font-medium">−{inr(snap.discount)}</td>
                </tr>
              )}
              {snap.tax > 0 && (
                <tr>
                  <td className="py-1 pr-2 text-slate-600">Tax</td>
                  <td className="py-1 text-right font-medium">{inr(snap.tax)}</td>
                </tr>
              )}
              <tr className="border-t-2 border-slate-900">
                <td className="py-1.5 pr-2 text-sm font-black">Total</td>
                <td className="py-1.5 text-right text-sm font-black">{inr(snap.total)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void downloadPdf()} loading={downloading}>
            Download invoice PDF
          </Button>
          <Button variant="secondary" onClick={shareEmail}>
            Share via email
          </Button>
          <Button variant="secondary" onClick={shareWhatsapp}>
            Share via WhatsApp
          </Button>
          <span className="ml-auto" />
          <Button variant="ghost" onClick={onDone}>
            View booking now
          </Button>
        </div>
      </div>
    </div>
  );
}
