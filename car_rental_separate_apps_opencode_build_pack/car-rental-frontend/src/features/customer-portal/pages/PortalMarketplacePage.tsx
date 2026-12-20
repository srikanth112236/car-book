import { useEffect, useState } from 'react';
import { mkMoney } from '@/lib/marketplace-money';
import { Link } from 'react-router-dom';
import { portalApi } from '../api/portal.api';
import { PanelListSkeleton } from '@/features/public/components/marketplace/MarketplaceSkeletons';

type MarketplaceBooking = {
  _id: string;
  bookingNumber: string;
  status: string;
  scheduledAt?: string;
  estimatedHours?: number;
  assetClass?: string;
  marketplaceListingId?: string;
  pricingSnapshot?: { total?: number };
  paymentSummary?: { paid?: number; balance?: number };
  driverId?: string;
  withDriver?: boolean;
  instantBook?: boolean;
  oneWay?: boolean;
  unreadMessages?: number;
  dropOffLocation?: { label?: string } | string;
  createdAt?: string;
};

const dropOffLabel = (d: MarketplaceBooking['dropOffLocation']) =>
  typeof d === 'string' ? d : d?.label || '';

const STATUS_BADGE: Record<string, string> = {
  Pending: 'bg-amber-100 text-amber-800',
  Confirmed: 'bg-emerald-100 text-emerald-800',
  'Ride Started': 'bg-teal-100 text-teal-800',
  'Ride In Progress': 'bg-teal-100 text-teal-800',
  Completed: 'bg-slate-100 text-slate-700',
  Cancelled: 'bg-red-100 text-red-700',
};

const inr = (n: number) => mkMoney(n);

export function PortalMarketplacePage() {
  const [rows, setRows] = useState<MarketplaceBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = () =>
    portalApi
      .marketplaceBookings()
      .then((data) => setRows(Array.isArray(data) ? data : []))
      .catch((e: any) => setError(e?.message || 'Could not load your marketplace bookings'));

  useEffect(() => {
    load().finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = async (row: MarketplaceBooking) => {
    const reason = window.prompt(`Why cancel ${row.bookingNumber}? (optional)`) || undefined;
    if (!window.confirm(`Cancel ${row.bookingNumber}? The cancellation policy decides any refund.`)) return;
    setError('');
    setMessage('');
    try {
      const result = await portalApi.cancelMarketplaceBooking(row._id, reason);
      setMessage(
        `${row.bookingNumber} cancelled. Refund tier: ${result?.tier ?? 'none'} (${result?.refundPct ?? 0}%) · ${inr(result?.refundAmount ?? 0)} refundable.`,
      );
      await load();
    } catch (e: any) {
      setError(e?.message || 'Could not cancel the booking');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Marketplace Bookings</h1>
          <p className="text-xs text-slate-500">Trips you booked through partner sellers.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/customer/marketplace/saved-searches"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
          >
            Saved searches
          </Link>
          <Link
            to="/customer/marketplace/analytics"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
          >
            View analytics
          </Link>
          <Link to="/marketplace" className="rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white">
            Browse marketplace
          </Link>
        </div>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{message}</div>}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white">
          <PanelListSkeleton rows={3} label="Loading marketplace bookings" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="text-sm font-semibold text-slate-900">No marketplace bookings yet</div>
          <div className="mt-1 text-xs text-slate-500">
              While signed in, browse the marketplace and book any vehicle class or one-way ride — your name and phone
              are prefilled and the booking appears here.
            </div>
        </div>
      ) : (
        rows.map((row) => (
          <div key={row._id} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <Link
                    to={`/customer/marketplace/${row._id}`}
                    className="font-mono text-sm font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                  >
                    {row.bookingNumber}
                  </Link>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[row.status] || 'bg-slate-100 text-slate-600'}`}>
                    {row.status}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs capitalize text-slate-600">{row.assetClass}</span>
                  {row.instantBook && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
                      ⚡ Instant book
                    </span>
                  )}
                  {row.oneWay && (
                    <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-800 ring-1 ring-sky-200">
                      One-way{dropOffLabel(row.dropOffLocation) ? ` → ${dropOffLabel(row.dropOffLocation)}` : ''}
                    </span>
                  )}
                  {row.unreadMessages ? (
                    <span
                      data-testid="unread-messages"
                      className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-bold text-teal-800 ring-1 ring-teal-200"
                    >
                      {row.unreadMessages} new message{row.unreadMessages === 1 ? '' : 's'}
                    </span>
                  ) : null}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {row.scheduledAt ? new Date(row.scheduledAt).toLocaleString() : ''}
                  {row.estimatedHours ? ` · ${row.estimatedHours}h` : ''}
                  {row.pricingSnapshot?.total ? ` · ${inr(row.pricingSnapshot.total)}` : ''}
                  {row.driverId ? ' · chauffeur assigned' : ''}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  to={`/customer/marketplace/${row._id}`}
                  className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700"
                >
                  View details
                </Link>
                {['Pending', 'Confirmed'].includes(row.status) && (
                  <button className="rounded-md border border-red-300 px-2 py-1 text-xs font-semibold text-red-700" onClick={() => cancel(row)}>
                    Cancel
                  </button>
                )}
                {row.status === 'Completed' && (
                  <>
                    <Link to="/marketplace/review" className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700">
                      Review
                    </Link>
                    <Link to="/marketplace/dispute" className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700">
                      Report issue
                    </Link>
                  </>
                )}
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
