import React from 'react';
import { Link } from 'react-router-dom';
import { useBookingQuota } from '@/features/bookings/hooks/useBookingQuota';

/**
 * Compact free-trial booking quota widget (used vs customTrialBookingLimit).
 * Locks booking creation when the quota is reached; shows a live progress bar otherwise.
 */
export function BookingQuotaWidget() {
  const { data, isLoading } = useBookingQuota();
  if (isLoading || !data || !data.isTrial) return null;

  const { bookingsUsed, trialBookingLimit, reached, close } = data;
  const pct = trialBookingLimit > 0 ? Math.min(100, Math.round((bookingsUsed / trialBookingLimit) * 100)) : 100;
  const locked = reached;

  return (
    <div
      data-testid="booking-quota-widget"
      className={`rounded-2xl border p-3.5 shadow-xs flex flex-col sm:flex-row sm:items-center gap-3 ${
        locked
          ? 'bg-rose-50 border-rose-300 text-rose-900'
          : close
            ? 'bg-amber-50 border-amber-300 text-amber-900'
            : 'bg-slate-50 border-slate-200 text-slate-800'
      }`}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[11px] font-extrabold uppercase tracking-wide flex items-center gap-1.5">
            <span aria-hidden="true">{locked ? '🔒' : close ? '⚠️' : '📦'}</span>
            Trial Booking Quota
          </span>
          <span className="text-xs font-black font-mono">
            {bookingsUsed} / {trialBookingLimit}
            {locked && ' — reached'}
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${
              locked ? 'bg-rose-500' : close ? 'bg-amber-400' : 'bg-indigo-500'
            }`}
            style={{ width: `${Math.max(4, pct)}%` }}
          />
        </div>
        <p className="text-[11px] mt-1.5 font-medium text-slate-600">
          {locked
            ? trialBookingLimit > 0
              ? `Free trial allows ${trialBookingLimit} bookings. Upgrade to keep creating trips.`
              : 'Trial booking creation is currently blocked. Upgrade to proceed.'
            : `${trialBookingLimit - bookingsUsed} of ${trialBookingLimit} free bookings remaining this trial.`}
        </p>
      </div>

      <Link
        to="/admin/saas-billing"
        className={`shrink-0 text-xs font-bold px-3.5 py-2 rounded-xl border text-center transition ${
          locked
            ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-600'
            : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
        }`}
      >
        {locked ? 'Upgrade to Unlock' : 'Manage Billing'}
      </Link>
    </div>
  );
}