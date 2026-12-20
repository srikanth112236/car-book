import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { BookingDetailView } from '@/features/public/components/marketplace/BookingDetail';
import { BookingChat } from '@/features/public/components/marketplace/BookingChat';
import { useMarketplaceCapabilities } from '@/features/marketplace/hooks/useMarketplaceCapabilities';
import type { MarketplaceBookingDetail } from '@/features/public/types/marketplace';

type VendorAction = 'confirm' | 'decline' | 'start' | 'complete';

/**
 * Seller-facing shared booking detail (Phase 5). Renders the same timeline,
 * price breakdown, cancellation preview and contact panel as the customer and
 * admin views, with the seller fulfilment actions (accept / decline / assign /
 * start / complete) and the request accept-by countdown.
 */
export function VendorBookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { allows } = useMarketplaceCapabilities();
  const [detail, setDetail] = useState<MarketplaceBookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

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
  }, [id, reloadKey]);

  const act = async (action: VendorAction) => {
    if (!detail) return;
    let reason: string | undefined;
    if (action === 'decline') {
      reason = window.prompt(`Reason for declining ${detail.bookingNumber}?`) || undefined;
      if (!window.confirm(`Decline ${detail.bookingNumber}?`)) return;
    }
    setBusy(action);
    setError('');
    setMessage('');
    try {
      await api(`/marketplace/seller-bookings/${detail._id}/${action}`, {
        method: 'POST',
        body: action === 'decline' ? { reason } : {},
      });
      const labels: Record<VendorAction, string> = {
        confirm: 'Booking confirmed — driver and contact details are now visible to the customer.',
        decline: 'Booking declined — the customer has been notified.',
        start: 'Trip started.',
        complete: 'Trip completed.',
      };
      setMessage(labels[action]);
      setReloadKey((k) => k + 1);
    } catch (e: any) {
      setError(e?.message || `Could not ${action} the booking`);
    } finally {
      setBusy('');
    }
  };

  const assignDriver = async () => {
    if (!detail) return;
    const driverId = window.prompt(`Driver ID to assign to ${detail.bookingNumber}?`);
    if (!driverId) return;
    setBusy('assign');
    setError('');
    setMessage('');
    try {
      await api(`/marketplace/seller-bookings/${detail._id}/assign-driver`, {
        method: 'POST',
        body: { driverId: driverId.trim() },
      });
      setMessage('Driver assigned.');
      setReloadKey((k) => k + 1);
    } catch (e: any) {
      setError(e?.message || 'Could not assign the driver');
    } finally {
      setBusy('');
    }
  };

  if (loading && !detail) {
    return (
      <div className="min-h-screen bg-slate-50 p-6">
        <div className="mx-auto max-w-5xl rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          Loading booking...
        </div>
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

  const status = detail.status;
  const pendingLive = status === 'Pending' && !detail.requestExpired;
  const canAccept = allows('marketplace.bookings.accept');
  const canCancel = allows('marketplace.bookings.cancel');
  const actions = (
    <>
      {status === 'Pending' && canAccept && (
        <>
          <button
            type="button"
            disabled={!pendingLive || Boolean(busy)}
            onClick={() => act('confirm')}
            className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'confirm' ? 'Confirming...' : 'Confirm'}
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => act('decline')}
            className="rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-bold text-red-700 transition hover:bg-red-50 disabled:opacity-50"
          >
            Decline
          </button>
        </>
      )}
      {status === 'Confirmed' && (
        <>
          {canAccept && detail.withDriver && !detail.contact?.driver && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => assignDriver()}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              Assign driver
            </button>
          )}
          {canAccept && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => act('start')}
              className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
            >
              Start trip
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => act('decline')}
              className="rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-bold text-red-700 transition hover:bg-red-50 disabled:opacity-50"
            >
              Cancel
            </button>
          )}
        </>
      )}
      {canAccept && ['Ride Started', 'Ride In Progress'].includes(status) && (
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => act('complete')}
          className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-slate-900 disabled:opacity-50"
        >
          Complete
        </button>
      )}
      {!canAccept && status === 'Pending' && (
        <span className="rounded-full bg-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
          Read-only for your role
        </span>
      )}
    </>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <BookingDetailView
        detail={detail}
        actions={actions}
        error={error}
        message={message}
        backLink={{ to: '/vendor/bookings', label: 'Back to booking inbox' }}
        chat={<BookingChat mode="seller" bookingRef={detail._id} />}
      />
    </div>
  );
}
