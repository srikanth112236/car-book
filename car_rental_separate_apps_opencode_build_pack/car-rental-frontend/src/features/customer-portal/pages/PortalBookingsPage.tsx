import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePortalStore } from '@/features/customer-portal/store';
import { Card } from '@/shared/components/ui/Card';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { Icon } from '@/shared/components/ui/Icon';
import { inr, fmtDateTime } from '@/lib/format';

const ACTIVE_STATUSES = ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress', 'Confirmed', 'Pending'];
const TERMINAL_CANCELLED = ['Cancelled', 'Lost', 'No Show', 'Refunded'];

export function PortalBookingsPage() {
  const [filter, setFilter] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');
  const snapshot = usePortalStore((s) => s.snapshot);
  const bookings = snapshot?.bookings ?? [];

  const filteredBookings = bookings.filter((b) => {
    if (filter === 'active') return ACTIVE_STATUSES.includes(b.status);
    if (filter === 'completed') return b.status === 'Completed';
    if (filter === 'cancelled') return TERMINAL_CANCELLED.includes(b.status);
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-ink tracking-tight sm:text-2xl">My Trips & Reservations</h1>
          <p className="text-xs text-ink-soft">Track active rides, check upcoming departure schedules, and view invoices.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/customer/deliveries" data-testid="portal-bookings-deliveries-link">
            <Button size="sm" variant="secondary" className="font-bold">
              Delivery bookings
            </Button>
          </Link>
          <Link to="/customer/book">
            <Button size="sm" className="font-bold shadow-xs">
              + Book New Trip
            </Button>
          </Link>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 border-b border-line pb-2">
        {(
          [
            { id: 'all', label: 'All Trips' },
            { id: 'active', label: 'Active & Upcoming' },
            { id: 'completed', label: 'Completed' },
            { id: 'cancelled', label: 'Cancelled' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              filter === tab.id
                ? 'bg-brand-600 text-white shadow-xs'
                : 'text-ink-soft hover:bg-brand-50 hover:text-brand-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Submitted Quote Inquiries (Leads) */}
      {snapshot?.leads && snapshot.leads.length > 0 && (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-ink flex items-center gap-2">
              <span>📋 My Quotation Requests</span>
              <span className="rounded-full bg-teal-100 px-2 py-0.5 text-xs text-teal-800 font-bold">
                {snapshot.leads.length} Active
              </span>
            </h2>
            <span className="text-xs text-ink-soft">Track inquiry status with sales team</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {snapshot.leads.map((l) => (
              <Card key={l._id} className="p-4 border-teal-100 bg-gradient-to-br from-teal-50/40 to-white">
                <div className="flex items-center justify-between border-b border-teal-100 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-teal-900">{l.leadNumber}</span>
                    <StatusBadge status={l.status} />
                  </div>
                  <span className="text-xs font-bold text-teal-700">₹{l.estimatedValue?.toLocaleString() ?? 0}</span>
                </div>

                <div className="mt-2 space-y-1 text-xs">
                  <p className="font-bold text-ink">
                    {l.pickup ?? 'Pickup'} {l.drop ? `→ ${l.drop}` : ''}
                  </p>
                  <div className="flex flex-wrap gap-2 text-ink-soft text-[11px]">
                    {l.tripType && <span className="rounded bg-teal-100/60 px-1.5 py-0.5 text-teal-900 font-semibold">{l.tripType}</span>}
                    {l.vehicleCategory && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{l.vehicleCategory}</span>}
                    {l.travelDate && <span>📅 {new Date(l.travelDate).toLocaleDateString()}</span>}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {filteredBookings.length === 0 ? (
        <EmptyState
          title="No trips found"
          description={
            filter === 'all'
              ? 'You have not booked any trips yet.'
              : `No trips match the "${filter}" filter.`
          }
        />
      ) : (
        <div className="space-y-3">
          {filteredBookings.map((b) => {
            const balance = b.paymentSummary?.balance ?? 0;
            return (
              <Link key={b._id} to={`/customer/bookings/${b._id}`} className="block group">
                <Card className="p-4 transition-all duration-150 group-hover:border-brand-500 group-hover:shadow-card">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-ink">{b.bookingNumber}</span>
                      <StatusBadge status={b.status} />
                      <Badge tone={b.withDriver === false ? 'neutral' : 'info'}>
                        {b.withDriver === false ? 'Self-Drive' : 'Chauffeured'}
                      </Badge>
                    </div>
                    <div className="text-right">
                      <span className="text-sm font-extrabold text-ink">{inr(b.pricingSnapshot.total)}</span>
                      {balance > 0 && (
                        <span className="block text-[10px] font-bold text-warn">Due: {inr(balance)}</span>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                    <div>
                      <p className="text-base font-bold text-ink">
                        {b.trip.pickup ?? 'Pickup'} <span className="text-brand-600">→</span> {b.trip.drop ?? 'Destination'}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-soft">
                        Scheduled: <span className="font-semibold text-ink">{fmtDateTime(b.scheduledAt)}</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-1 text-xs font-bold text-brand-700 group-hover:underline">
                      <span>View Details</span>
                      <Icon name="chevron" className="h-3.5 w-3.5" />
                    </div>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
