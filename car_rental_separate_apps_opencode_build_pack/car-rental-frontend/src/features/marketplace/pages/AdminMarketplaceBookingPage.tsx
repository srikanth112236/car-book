import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api-client';
import { BookingDetailView } from '@/features/public/components/marketplace/BookingDetail';
import { BookingChat } from '@/features/public/components/marketplace/BookingChat';
import { BookingDetailSkeleton } from '@/features/public/components/marketplace/MarketplaceSkeletons';
import type { MarketplaceBookingDetail } from '@/features/public/types/marketplace';

/** Tenant/superadmin marketplace booking lookup (Phase 5). */
export function AdminMarketplaceBookingLookupPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const basePath = location.pathname.startsWith('/admin/')
    ? '/admin/marketplace/bookings'
    : '/superadmin/marketplace/bookings';
  const [reference, setReference] = useState('');

  const open = (e: React.FormEvent) => {
    e.preventDefault();
    const value = reference.trim();
    if (!value) return;
    navigate(`${basePath}/${encodeURIComponent(value)}`);
  };

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">
          <ShieldCheck size={14} aria-hidden />
          Marketplace governance
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Marketplace bookings</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          Open any marketplace booking to review the shared timeline, price breakdown, cancellation preview and
          contact details. Search by booking number or booking ID — owner contact stays hidden until the booking is
          confirmed.
        </p>

        <form onSubmit={open} className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
          <label htmlFor="admin-booking-ref" className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Booking number or booking ID
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              id="admin-booking-ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. BK-2026-123456"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
            />
            <button
              type="submit"
              disabled={!reference.trim()}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50"
            >
              Open booking
            </button>
          </div>
        </form>

        <div className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs leading-relaxed text-slate-500">
          Seller actions (confirm, decline, assign driver, start, complete) stay in the seller booking inbox. Platform
          admins get read-only visibility for support, disputes and trust reviews.
        </div>
      </div>
    </div>
  );
}

/** Tenant/superadmin shared booking detail (read-only). */
export function AdminMarketplaceBookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const backPath = location.pathname.startsWith('/admin/')
    ? '/admin/marketplace/bookings'
    : '/superadmin/marketplace/bookings';
  const [detail, setDetail] = useState<MarketplaceBookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api<MarketplaceBookingDetail>(`/marketplace/seller-bookings/${encodeURIComponent(String(id || ''))}`)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((e: any) => {
        if (!cancelled) {
          setDetail(null);
          setError(e?.message || 'Could not load the booking');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="mk-root min-h-screen bg-slate-50 pb-10">
        <BookingDetailSkeleton />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="min-h-screen bg-slate-50 p-6">
        <div className="mx-auto max-w-5xl rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
          {error || 'Booking not found'}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f7f4ee]">
      <BookingDetailView
        detail={detail}
        error={error}
        backLink={{ to: backPath, label: 'Search another booking' }}
        chat={<BookingChat mode="admin" bookingRef={detail._id} />}
      />
    </div>
  );
}
