import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { deliveryApi, DeliveryApiError } from '@/features/public/api/deliveryApi';
import type { DeliveryCustomerBooking } from '@/features/public/types/delivery';

function errorMessage(err: unknown): string {
  if (err instanceof DeliveryApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Could not load your delivery bookings.';
}

function formatMoney(value: number): string {
  return `\u20B9${Number(value || 0).toFixed(2)}`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : value;
}

/**
 * Customer portal "My delivery bookings" (Phase 2 login-to-book).
 * Lists only the authenticated customer's own delivery bookings with safe
 * route summaries, status, receipt total and a tracking link when valid.
 */
export function PortalDeliveriesPage() {
  const [items, setItems] = useState<DeliveryCustomerBooking[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setUnauthorized(false);
    try {
      const result = await deliveryApi.listMyBookings(1, 20);
      setItems(Array.isArray(result.items) ? result.items : []);
      setTotal(Number(result.total ?? 0));
    } catch (err) {
      if (err instanceof DeliveryApiError && (err.status === 401 || err.status === 403)) {
        setUnauthorized(true);
        setError('Your customer session has expired. Sign in again to view your delivery bookings.');
      } else {
        setError(errorMessage(err));
      }
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div data-testid="portal-deliveries-page" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">My delivery bookings</h1>
          <p className="text-xs text-ink-soft">
            Deliveries booked from your customer account. Tracking links remain scoped to each booking.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/delivery"
            data-testid="portal-deliveries-book-new"
            className="rounded-xl bg-brand-600 px-3 py-2 text-xs font-bold text-white hover:bg-brand-700"
          >
            Book a delivery
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            data-testid="portal-deliveries-refresh"
            className="rounded-xl border border-line px-3 py-2 text-xs font-bold text-ink-soft disabled:opacity-45"
          >
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          data-testid="portal-deliveries-error"
          className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-800"
        >
          <p>{error}</p>
          {unauthorized ? (
            <Link
              to="/customer/login?redirect=/customer/deliveries"
              data-testid="portal-deliveries-sign-in"
              className="mt-2 inline-block rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white"
            >
              Sign in
            </Link>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <p data-testid="portal-deliveries-loading" className="text-xs text-ink-soft">
          Loading your delivery bookings...
        </p>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <div
          data-testid="portal-deliveries-empty"
          className="rounded-2xl border border-line bg-surface p-6 text-center text-xs text-ink-soft"
        >
          <p className="font-bold text-ink">No delivery bookings yet</p>
          <p className="mt-1">Your signed-in delivery bookings will appear here after you book.</p>
          <Link
            to="/delivery"
            className="mt-3 inline-block rounded-xl bg-brand-600 px-3 py-2 text-xs font-bold text-white"
          >
            Book a delivery
          </Link>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="space-y-3" data-testid="portal-deliveries-list">
          <p data-testid="portal-deliveries-total" className="text-[11px] font-semibold text-ink-soft">
            {total} booking{total === 1 ? '' : 's'}
          </p>
          {items.map((booking) => (
            <article
              key={booking.jobId}
              data-testid="portal-delivery-item"
              data-job-id={booking.jobId}
              className="rounded-2xl border border-line bg-surface p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-sm font-bold text-ink">{booking.jobNumber}</p>
                  <p className="text-[11px] text-ink-soft">
                    {formatDate(booking.createdAt)} · {booking.vehicleClass} · {formatMoney(booking.total)}
                  </p>
                </div>
                <span className="rounded-full border border-line px-2.5 py-1 text-[10px] font-bold uppercase">
                  {booking.status}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-ink-soft">
                Pickup: {booking.pickup.locality || booking.pickup.pincode || '—'} → Drop:{' '}
                {booking.drop.locality || booking.drop.pincode || '—'}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="rounded-full border border-line px-2 py-0.5 text-[10px]">
                  Payment: {booking.paymentStatus}
                </span>
                {booking.trackingUrl ? (
                  <Link
                    to={new URL(booking.trackingUrl, window.location.origin).pathname}
                    data-testid="portal-delivery-track-link"
                    className="font-bold text-teal-700 underline underline-offset-2"
                  >
                    Live tracking
                  </Link>
                ) : (
                  <span data-testid="portal-delivery-track-unavailable" className="text-ink-soft">
                    Tracking link expired
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}
