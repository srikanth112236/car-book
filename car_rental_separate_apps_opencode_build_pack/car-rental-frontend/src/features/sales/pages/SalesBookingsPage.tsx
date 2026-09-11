import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/app/store';
import { leadsApi } from '@/features/leads/api/leads.api';
import { bookingsApi } from '@/features/bookings/api/bookings.api';
import { Card } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import { Booking } from '@/features/bookings/types';

export function SalesBookingsPage() {
  const user = useAuthStore((s) => s.user);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);

  // 1. Fetch user's assigned leads
  const { data: leadsData } = useQuery({
    queryKey: ['sales', 'leads', user?._id],
    queryFn: () => leadsApi.allForPipeline({ assignedUserId: user?._id }),
    enabled: !!user?._id,
  });

  const leadIds = useMemo(() => (leadsData?.data || []).map((l) => l._id), [leadsData]);

  // 2. Fetch bookings matching user's leads
  const { data: bookingsData, isLoading, refetch } = useQuery({
    queryKey: ['sales', 'bookings', leadIds],
    queryFn: () => (leadIds.length > 0 ? bookingsApi.all(undefined, undefined, undefined, leadIds) : Promise.resolve({ success: true, data: [] as Booking[], meta: { total: 0, page: 1, limit: 200, pages: 0 } })),
    enabled: leadIds.length > 0,
  });

  const bookings = useMemo(() => bookingsData?.data || [], [bookingsData]);

  // Client-side filter
  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const num = b.bookingNumber?.toLowerCase() || '';
        const cust = (b.customer?.name || (b.customer as any)?.fullName || '').toLowerCase();
        const phone = (b.customer?.phone || '').toLowerCase();
        const cat = (b.vehicleCategory || (b.vehicle as any)?.registrationNumber || '').toLowerCase();
        if (!num.includes(q) && !cust.includes(q) && !phone.includes(q) && !cat.includes(q)) return false;
      }
      return true;
    });
  }, [bookings, search, statusFilter]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">My Converted Bookings</h1>
            <Badge tone="info">Read Only</Badge>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Confirmed reservations and rental contracts originating from your assigned customer inquiries.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            <Icon name="refresh" className="mr-1.5 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Filter toolbar */}
      <Card className="p-4 bg-surface">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Icon name="search" className="absolute left-3 top-2.5 h-4 w-4 text-ink-mute" />
            <input
              type="text"
              placeholder="Search by booking #, customer name, phone, vehicle..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="Confirmed">Confirmed</option>
              <option value="InProgress">In Progress</option>
              <option value="Completed">Completed</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Draft">Draft</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>
        </div>
      </Card>

      {/* Bookings Table */}
      <Card className="bg-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-ink">
            <thead className="bg-slate-50 border-b border-line text-[11px] font-semibold text-ink-mute uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Booking Reference</th>
                <th className="px-4 py-3">Customer Info</th>
                <th className="px-4 py-3">Assigned Vehicle</th>
                <th className="px-4 py-3">Trip Specifications</th>
                <th className="px-4 py-3">Scheduled Pickup</th>
                <th className="px-4 py-3">Fare & Financials</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-ink-mute">
                    Loading your bookings...
                  </td>
                </tr>
              ) : filteredBookings.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-ink-mute">
                    <Icon name="booking" className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                    No converted bookings found for your leads.
                  </td>
                </tr>
              ) : (
                filteredBookings.map((b) => (
                  <tr
                    key={b._id}
                    className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                    onClick={() => setSelectedBooking(b)}
                  >
                    <td className="px-4 py-3 font-semibold">
                      <div className="font-bold text-ink">{b.bookingNumber}</div>
                      <div className="text-[11px] text-ink-mute">
                        {new Date(b.createdAt).toLocaleDateString()}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">
                        {b.customer?.name || (b.customer as any)?.fullName || 'Direct Client'}
                      </div>
                      <div className="text-[11px] text-ink-mute">
                        {b.customer?.phone ? `📞 ${b.customer.phone}` : '—'}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      {b.vehicle ? (
                        <div>
                          <div className="font-bold text-slate-900">
                            {(b.vehicle as any).registrationNumber}
                          </div>
                          <div className="text-[11px] text-ink-mute">
                            {(b.vehicle as any).make} {(b.vehicle as any).model}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-600 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                          {b.vehicleCategory || 'Unassigned'}
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-medium text-ink">{b.bookingType || 'Rental'}</div>
                      <div className="text-[11px] text-ink-mute truncate max-w-[180px]">
                        {(b.trip as any)?.pickupLocation || (b.trip as any)?.pickup || 'Standard City'}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-medium text-brand-700">
                        {b.scheduledAt ? new Date(b.scheduledAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                      </div>
                      <div className="text-[11px] text-ink-mute">
                        {b.scheduledAt ? new Date(b.scheduledAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-bold text-emerald-700 text-sm">
                        ₹{(b.pricing?.totalPrice || (b as any).totalAmount || 0).toLocaleString()}
                      </div>
                      <div className="text-[11px] text-ink-mute">
                        Advance: ₹{(b.pricing?.advancePaid || (b as any).advancePaid || 0).toLocaleString()}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <StatusBadge status={b.status} />
                    </td>

                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedBooking(b);
                        }}
                      >
                        Details
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Read-Only Booking Details Modal */}
      {selectedBooking && (
        <Modal
          open={!!selectedBooking}
          onClose={() => setSelectedBooking(null)}
          title={`Booking Dossier: ${selectedBooking.bookingNumber}`}
        >
          <div className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h4 className="font-bold text-base text-ink">{selectedBooking.bookingNumber}</h4>
                <p className="text-xs text-ink-mute">
                  Reservation Created: {new Date(selectedBooking.createdAt).toLocaleString()}
                </p>
              </div>
              <Badge tone="ok">{selectedBooking.status}</Badge>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Customer</span>
                <span className="font-bold text-ink mt-0.5 block">
                  {selectedBooking.customer?.name || (selectedBooking.customer as any)?.fullName || 'Direct Customer'}
                </span>
                <span className="text-ink-mute text-[11px] block mt-0.5">
                  📞 {selectedBooking.customer?.phone || '—'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Allocated Vehicle</span>
                <span className="font-bold text-ink mt-0.5 block">
                  {selectedBooking.vehicle
                    ? `${(selectedBooking.vehicle as any).registrationNumber} (${(selectedBooking.vehicle as any).make} ${(selectedBooking.vehicle as any).model})`
                    : selectedBooking.vehicleCategory || 'Unassigned Category'}
                </span>
                <span className="text-ink-mute text-[11px] block mt-0.5">
                  Chauffeur: {selectedBooking.driver ? (selectedBooking.driver as any).name : 'Self-Drive / Unassigned'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Trip Type & Schedule</span>
                <span className="font-bold text-ink mt-0.5 block">
                  {selectedBooking.bookingType || 'Rental'}
                </span>
                <span className="text-brand-700 text-[11px] block mt-0.5 font-medium">
                  ⏰ {selectedBooking.scheduledAt ? new Date(selectedBooking.scheduledAt).toLocaleString() : 'Immediate'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Financial Overview</span>
                <span className="font-black text-emerald-700 mt-0.5 block text-sm">
                  Total: ₹{(selectedBooking.pricing?.totalPrice || (selectedBooking as any).totalAmount || 0).toLocaleString()}
                </span>
                <span className="text-ink-mute text-[11px] block mt-0.5">
                  Advance: ₹{(selectedBooking.pricing?.advancePaid || (selectedBooking as any).advancePaid || 0).toLocaleString()}
                </span>
              </div>
            </div>

            {selectedBooking.notes && (
              <div className="p-3 bg-slate-50 rounded border border-line text-xs">
                <span className="font-bold text-ink block mb-1">Booking Notes:</span>
                <p className="text-ink-mute">{selectedBooking.notes}</p>
              </div>
            )}

            <div className="pt-2 flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setSelectedBooking(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default SalesBookingsPage;
