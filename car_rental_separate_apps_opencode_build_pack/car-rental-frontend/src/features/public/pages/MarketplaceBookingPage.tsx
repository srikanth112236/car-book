import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Clock, Lock, Search, ShieldCheck } from 'lucide-react';
import { publicApi } from '../api/publicApi';
import { BookingDetailView } from '../components/marketplace/BookingDetail';
import { BookingChat } from '../components/marketplace/BookingChat';
import { BookingDetailSkeleton } from '../components/marketplace/MarketplaceSkeletons';
import { readLastBooking, saveLastBooking } from '../lib/last-booking';
import type { MarketplaceBookingDetail } from '../types/marketplace';
import '../components/marketplace/marketplace.css';

/**
 * Public marketplace booking tracker (Phase 5). Guests look up a booking with
 * the booking number + phone used to book, then see the shared booking detail
 * (timeline, price breakdown, cancellation preview and contact reveal gated on
 * confirmation) and can cancel while the policy allows.
 */
export function MarketplaceBookingPage() {
  const [searchParams] = useSearchParams();
  const [bookingNumber, setBookingNumber] = useState(searchParams.get('bookingNumber') || '');
  const [phone, setPhone] = useState(searchParams.get('phone') || '');
  const [detail, setDetail] = useState<MarketplaceBookingDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const autoRan = useRef(false);

  const lookup = async (num = bookingNumber, ph = phone) => {
    const cleanNumber = num.trim();
    const cleanPhone = ph.trim();
    if (!cleanNumber || !cleanPhone) {
      setError('Enter both your booking number and the phone used to book');
      return;
    }
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const result = await publicApi.lookupMarketplaceBooking({ bookingNumber: cleanNumber, phone: cleanPhone });
      setDetail(result as MarketplaceBookingDetail);
      saveLastBooking({ bookingNumber: cleanNumber, phone: cleanPhone });
    } catch (e: any) {
      setDetail(null);
      setError(e?.message || 'Booking not found for those details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (autoRan.current) return;
    autoRan.current = true;
    const last = readLastBooking();
    const paramNumber = searchParams.get('bookingNumber') || '';
    const paramPhone = searchParams.get('phone') || '';
    const num = paramNumber || last?.bookingNumber || '';
    const ph = paramPhone || (last && (!paramNumber || last.bookingNumber === paramNumber) ? last.phone : '');
    if (!bookingNumber && num) setBookingNumber(num);
    if (!phone && ph) setPhone(ph);
    if (num && ph) void lookup(num, ph);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = async () => {
    if (!detail) return;
    const confirmed = window.confirm(
      `Cancel booking ${detail.bookingNumber}? The cancellation policy shown decides any refund.`,
    );
    if (!confirmed) return;
    setCancelBusy(true);
    setError('');
    setMessage('');
    try {
      const result: any = await publicApi.cancelMarketplaceBookingPublic({
        bookingNumber: detail.bookingNumber,
        phone: phone.trim(),
      });
      setMessage(
        `Booking ${detail.bookingNumber} cancelled. Refund tier: ${result?.tier ?? 'none'} (${result?.refundPct ?? 0}%).`,
      );
      await lookup(detail.bookingNumber, phone.trim());
    } catch (e: any) {
      setError(e?.message || 'Could not cancel the booking');
    } finally {
      setCancelBusy(false);
    }
  };

  if (detail) {
    return (
      <div className="mk-root min-h-screen bg-[#f7f4ee]">
        <BookingDetailView
          detail={detail}
          onCancel={cancel}
          cancelBusy={cancelBusy}
          error={error}
          message={message}
          backLink={{ to: '/marketplace', label: 'Back to marketplace' }}
          chat={<BookingChat mode="public" bookingRef={detail.bookingNumber} phone={phone.trim()} />}
        />
        <div className="mx-auto max-w-5xl px-4 pb-12 sm:px-6">
          <button
            type="button"
            onClick={() => {
              setDetail(null);
              setMessage('');
              setError('');
            }}
            className="mk-tap inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f5e4f] hover:underline"
          >
            <Search size={13} aria-hidden /> Track another booking
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mk-root min-h-screen bg-[#f7f4ee]">
      <div className="mx-auto max-w-2xl px-4 pb-20 pt-8 sm:px-6">
        <Link
          to="/marketplace"
          className="mk-tap inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f5e4f] hover:underline"
        >
          <ArrowLeft size={13} aria-hidden /> Back to marketplace
        </Link>

        <div className="mt-5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#5d6a65]">
            <ShieldCheck size={12} aria-hidden className="text-[#0f5e4f]" /> Guest booking tracker
          </span>
          <h1 className="mk-display mt-3 text-3xl font-bold tracking-[-0.03em] text-[#12201c] sm:text-4xl">
            Track your booking
          </h1>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#5d6a65]">
            Enter the booking number from your confirmation and the phone number you used. You&apos;ll see the
            owner&apos;s status, price breakdown and cancellation options — no account needed.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void lookup();
          }}
          className="mt-6 rounded-[26px] border border-[#e5dfd3] bg-[#fffdf9] p-5 shadow-[0_24px_60px_-42px_rgba(18,32,28,0.45)] sm:p-6"
        >
          {error && (
            <div role="alert" className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="space-y-4">
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#5d6a65]">Booking number</span>
              <input
                id="booking-number"
                name="bookingNumber"
                required
                autoComplete="off"
                placeholder="e.g. BK-2026-123456"
                value={bookingNumber}
                onChange={(e) => setBookingNumber(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5 text-sm font-medium text-[#12201c] outline-none transition placeholder:text-[#a4aca7] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#5d6a65]">Phone number</span>
              <input
                id="booking-phone"
                name="phone"
                required
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="Phone number used for the booking"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5 text-sm font-medium text-[#12201c] outline-none transition placeholder:text-[#a4aca7] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="mk-tap mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0f5e4f] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#0c4f43] disabled:opacity-60"
          >
            <Search size={15} aria-hidden />
            {loading ? 'Looking up booking...' : 'Track booking'}
          </button>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px] text-[#8b948f]">
            <span className="inline-flex items-center gap-1">
              <Lock size={11} aria-hidden /> Verified against the booking record
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock size={11} aria-hidden /> Cancellation refund preview updates live
            </span>
          </div>
        </form>

        {loading && <BookingDetailSkeleton />}

        <div className="mt-5 rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] px-4 py-3.5 text-[11px] leading-relaxed text-[#5d6a65]">
          Lost your booking number? Check the confirmation card or the SMS/email sent when you booked, or contact the
          operator from your booking details. Reviews and disputes also use this booking number + phone pair.
        </div>
      </div>
    </div>
  );
}
