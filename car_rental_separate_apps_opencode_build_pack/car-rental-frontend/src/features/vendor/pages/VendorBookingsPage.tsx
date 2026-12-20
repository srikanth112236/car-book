import { useEffect, useState } from 'react';
import { mkMoney } from '@/lib/marketplace-money';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { useMarketplaceCapabilities } from '@/features/marketplace/hooks/useMarketplaceCapabilities';

type SellerBooking = {
  _id: string;
  bookingNumber: string;
  status: string;
  scheduledAt?: string;
  estimatedHours?: number;
  assetClass?: string;
  marketplaceListingId?: string;
  pricingSnapshot?: { total?: number };
  paymentSummary?: { paid?: number; balance?: number };
  withDriver?: boolean;
  driverId?: string;
  oneWay?: boolean;
  instantBook?: boolean;
  marketplaceMode?: string;
  marketplaceAcceptBy?: string;
  unreadMessages?: number;
  dropOffLocation?: { label?: string } | string;
};

const dropOffLabel = (d: SellerBooking['dropOffLocation']) =>
  typeof d === 'string' ? d : d?.label || '';

const STATUS_BADGE: Record<string, string> = {
  Pending: 'bg-amber-100 text-amber-800',
  Confirmed: 'bg-emerald-100 text-emerald-800',
  'Driver Assigned': 'bg-blue-100 text-blue-800',
  'Driver Accepted': 'bg-blue-100 text-blue-800',
  'Driver Arrived': 'bg-blue-100 text-blue-800',
  'Ride Started': 'bg-teal-100 text-teal-800',
  'Ride In Progress': 'bg-teal-100 text-teal-800',
  Completed: 'bg-slate-100 text-slate-700',
  Cancelled: 'bg-red-100 text-red-700',
  'No Show': 'bg-red-100 text-red-700',
  Refunded: 'bg-red-100 text-red-700',
};

const inr = (n: number) => mkMoney(n);

/** Countdown until the owner's accept-by deadline (Phase 5). */
function AcceptCountdown({ acceptBy }: { acceptBy?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  if (!acceptBy) return null;
  const ms = new Date(acceptBy).getTime() - now;
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) {
    return (
      <span data-testid="accept-countdown" className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
        Request expired
      </span>
    );
  }
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const label = hours > 0 ? `${hours}h ${String(minutes).padStart(2, '0')}m` : `${minutes}m`;
  return (
    <span
      data-testid="accept-countdown"
      className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200"
    >
      Accept within {label}
    </span>
  );
}

export function VendorBookingsPage() {
  const { allows } = useMarketplaceCapabilities();
  const canAccept = allows('marketplace.bookings.accept');
  const canCancel = allows('marketplace.bookings.cancel');
  const [rows, setRows] = useState<SellerBooking[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    api<SellerBooking[]>(`/marketplace/seller-bookings${qs}`)
      .then((data) => {
        if (!cancelled) setRows(Array.isArray(data) ? data : []);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load bookings');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status, reloadKey]);

  const act = async (row: SellerBooking, action: 'confirm' | 'decline' | 'start' | 'complete') => {
    let reason: string | undefined;
    if (action === 'decline') {
      reason = window.prompt(`Reason for declining ${row.bookingNumber}?`) || undefined;
      if (!window.confirm(`Decline ${row.bookingNumber}?`)) return;
    }
    setError('');
    setMessage('');
    try {
      await api(`/marketplace/seller-bookings/${row._id}/${action}`, { method: 'POST', body: action === 'decline' ? { reason } : {} });
      setMessage(`${row.bookingNumber}: ${action}d`);
      reload();
    } catch (e: any) {
      setError(e?.message || `Could not ${action} the booking`);
    }
  };

  const assignDriver = async (row: SellerBooking) => {
    const driverId = window.prompt(`Driver ID to assign to ${row.bookingNumber}?`);
    if (!driverId) return;
    setError('');
    setMessage('');
    try {
      await api(`/marketplace/seller-bookings/${row._id}/assign-driver`, { method: 'POST', body: { driverId } });
      setMessage(`${row.bookingNumber}: driver assigned`);
      reload();
    } catch (e: any) {
      setError(e?.message || 'Could not assign the driver');
    }
  };

  const Actions = ({ row }: { row: SellerBooking }) => {
    const expired = row.marketplaceAcceptBy ? new Date(row.marketplaceAcceptBy).getTime() <= Date.now() : false;
    return (
      <div className="flex flex-wrap gap-2">
        <Link
          to={`/vendor/bookings/${row._id}`}
          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          View
        </Link>
        {canAccept && row.status === 'Confirmed' && row.withDriver && !row.driverId && (
          <button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700" onClick={() => assignDriver(row)}>
            Assign driver
          </button>
        )}
        {canAccept && row.status === 'Pending' && (
          <>
            <button
              className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              disabled={expired}
              title={expired ? 'Request expired' : undefined}
              onClick={() => act(row, 'confirm')}
            >
              Confirm
            </button>
            <button className="rounded-md border border-red-300 px-2 py-1 text-xs font-semibold text-red-700" onClick={() => act(row, 'decline')}>
              Decline
            </button>
          </>
        )}
        {row.status === 'Confirmed' && (
          <>
            {canAccept && (
              <button className="rounded-md bg-teal-700 px-2 py-1 text-xs font-semibold text-white" onClick={() => act(row, 'start')}>
                Start trip
              </button>
            )}
            {canCancel && (
              <button className="rounded-md border border-red-300 px-2 py-1 text-xs font-semibold text-red-700" onClick={() => act(row, 'decline')}>
                Cancel
              </button>
            )}
          </>
        )}
        {canAccept && ['Ride Started', 'Ride In Progress'].includes(row.status) && (
          <button className="rounded-md bg-slate-800 px-2 py-1 text-xs font-semibold text-white" onClick={() => act(row, 'complete')}>
            Complete
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Booking Inbox</h1>
          <p className="text-sm text-slate-500 mt-1">Marketplace bookings assigned to your company: confirm, hand over and complete.</p>
        </div>
        <select className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {['Pending', 'Confirmed', 'Ride Started', 'Ride In Progress', 'Completed', 'Cancelled'].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {message && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading bookings...</div>
        ) : rows.length === 0 ? (
          <div className="p-6">
            <div className="text-sm font-semibold text-slate-900">No marketplace bookings yet</div>
            <div className="mt-1 text-xs text-slate-500">Customer booking requests appear here as soon as they are made.</div>
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Booking</th>
                <th className="px-4 py-3">Scheduled</th>
                <th className="px-4 py-3">Asset</th>
                <th className="px-4 py-3">Total</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => (
                <tr key={row._id}>
                  <td className="px-4 py-3">
                    <Link
                      to={`/vendor/bookings/${row._id}`}
                      className="font-mono text-xs font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                    >
                      {row.bookingNumber}
                    </Link>
                    {row.marketplaceListingId && <div className="text-[10px] text-slate-400">listing {row.marketplaceListingId}</div>}
                    <div className="mt-1 flex flex-wrap gap-1">
                      {row.instantBook && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 ring-1 ring-amber-200">
                          ⚡ Instant book
                        </span>
                      )}
                      {row.status === 'Pending' && row.marketplaceAcceptBy && (
                        <AcceptCountdown acceptBy={row.marketplaceAcceptBy} />
                      )}
                      {row.oneWay && (
                        <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-800 ring-1 ring-sky-200">
                          One-way{dropOffLabel(row.dropOffLocation) ? ` → ${dropOffLabel(row.dropOffLocation)}` : ''}
                        </span>
                      )}
                      {row.unreadMessages ? (
                        <span
                          data-testid="unread-messages"
                          className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-800 ring-1 ring-teal-200"
                        >
                          {row.unreadMessages} new message{row.unreadMessages === 1 ? '' : 's'}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {row.scheduledAt ? new Date(row.scheduledAt).toLocaleString() : '-'}
                    {row.estimatedHours ? ` · ${row.estimatedHours}h` : ''}
                  </td>
                  <td className="px-4 py-3 capitalize text-slate-600">{row.assetClass || '-'}</td>
                  <td className="px-4 py-3 text-slate-700">{inr(row.pricingSnapshot?.total || 0)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[row.status] || 'bg-slate-100 text-slate-600'}`}>
                      {row.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <Actions row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
