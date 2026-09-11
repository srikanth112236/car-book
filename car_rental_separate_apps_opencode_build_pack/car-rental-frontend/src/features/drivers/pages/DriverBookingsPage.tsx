import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { Modal } from '@/shared/components/ui/Modal';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';

export const DriverBookingsPage: React.FC = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuthStore();
  const { activeBranchName } = useBranchStore();

  const [activeTab, setActiveTab] = useState<'all' | 'upcoming' | 'inprogress' | 'completed' | 'cancelled'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBooking, setSelectedBooking] = useState<any | null>(null);

  // Fetch all bookings
  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['driver', 'my-bookings', user?.email, user?._id],
    queryFn: () => api<any>('/bookings?limit=100').catch(() => null),
  });

  // Filter bookings strictly to this driver
  const myBookings = useMemo(() => {
    const list = Array.isArray(bookingsData)
      ? bookingsData
      : bookingsData?.data || bookingsData?.items || bookingsData?.bookings || [];

    const userEmail = (user?.email || '').toLowerCase();
    const userPhone = user?.phone || '';
    const driverId = (user as any)?.driverId || user?._id;

    return list.filter((b: any) => {
      const bDriverEmail = (b.driverEmail || b.driver?.email || '').toLowerCase();
      const bDriverPhone = b.driverPhone || b.driver?.phone || '';
      const bDriverId = b.driverId || b.driver?._id;

      const isDirectMatch =
        (userEmail && bDriverEmail && userEmail === bDriverEmail) ||
        (driverId && bDriverId && String(bDriverId) === String(driverId)) ||
        (userPhone && bDriverPhone && userPhone === bDriverPhone);

      // If viewing as an Admin in preview mode without driverId, show all branch bookings
      if (!isDirectMatch && user?.role !== 'DRIVER' && !(user as any)?.isDriver) {
        return true;
      }
      return isDirectMatch;
    });
  }, [bookingsData, user]);

  // Tab & search filtering
  const filteredBookings = useMemo(() => {
    return myBookings.filter((b: any) => {
      const status = (b.status || '').toLowerCase();

      // Tab filter
      if (activeTab === 'upcoming') {
        const isUpcoming = ['pending', 'confirmed', 'driver assigned', 'driver accepted', 'scheduled'].includes(status);
        if (!isUpcoming) return false;
      } else if (activeTab === 'inprogress') {
        const isInProgress = ['driver arrived', 'ride started', 'ride in progress'].includes(status);
        if (!isInProgress) return false;
      } else if (activeTab === 'completed') {
        if (status !== 'completed') return false;
      } else if (activeTab === 'cancelled') {
        if (status !== 'cancelled' && status !== 'rejected') return false;
      }

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const num = (b.bookingNumber || '').toLowerCase();
        const cust = (b.customerName || b.customer?.name || '').toLowerCase();
        const pickup = (b.pickupLocation || b.trip?.pickup || '').toLowerCase();
        const drop = (b.dropoffLocation || b.trip?.drop || '').toLowerCase();
        const plate = (b.plateNumber || b.vehicle?.registrationNumber || '').toLowerCase();
        return num.includes(q) || cust.includes(q) || pickup.includes(q) || drop.includes(q) || plate.includes(q);
      }
      return true;
    });
  }, [myBookings, activeTab, searchQuery]);

  // Status badge styling helper
  const getStatusBadge = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s.includes('in progress') || s.includes('started')) {
      return 'bg-emerald-500/15 text-emerald-700 border-emerald-300 animate-pulse';
    }
    if (s.includes('arrived')) {
      return 'bg-sky-500/15 text-sky-700 border-sky-300';
    }
    if (s.includes('accepted')) {
      return 'bg-indigo-500/15 text-indigo-700 border-indigo-300';
    }
    if (s.includes('assigned') || s.includes('confirmed')) {
      return 'bg-amber-500/15 text-amber-800 border-amber-300';
    }
    if (s.includes('completed')) {
      return 'bg-emerald-100 text-emerald-800 border-emerald-300';
    }
    if (s.includes('cancelled')) {
      return 'bg-rose-100 text-rose-800 border-rose-300';
    }
    return 'bg-slate-100 text-slate-700 border-slate-300';
  };

  const counts = useMemo(() => {
    let upcoming = 0;
    let inProgress = 0;
    let completed = 0;
    let cancelled = 0;

    myBookings.forEach((b: any) => {
      const s = (b.status || '').toLowerCase();
      if (['pending', 'confirmed', 'driver assigned', 'driver accepted', 'scheduled'].includes(s)) upcoming++;
      else if (['driver arrived', 'ride started', 'ride in progress'].includes(s)) inProgress++;
      else if (s === 'completed') completed++;
      else if (['cancelled', 'rejected'].includes(s)) cancelled++;
    });

    return { total: myBookings.length, upcoming, inProgress, completed, cancelled };
  }, [myBookings]);

  if (isLoading) {
    return (
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <Skeleton className="h-14 w-full" />
        <div className="grid grid-cols-4 gap-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6 bg-slate-50 min-h-screen font-sans">
      {/* Top Header Banner */}
      <div className="bg-slate-900 text-white p-5 rounded-2xl shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 bg-emerald-500 text-slate-950 font-black rounded-xl flex items-center justify-center text-2xl shadow-sm">
            📋
          </div>
          <div>
            <h1 className="text-xl font-black text-white tracking-tight">My Assigned Bookings & Rides</h1>
            <p className="text-xs text-slate-300 mt-0.5">
              Chauffeur Roster | Operational Hub: <strong className="text-amber-400">{activeBranchName}</strong>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            onClick={() => navigate('/driver/duty')}
            className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs shadow-xs"
          >
            🚖 Open Duty Console &rarr;
          </Button>
          <Button
            onClick={() => navigate('/driver/inspection')}
            className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs border border-slate-700"
          >
            📋 Vehicle Inspection Desk
          </Button>
        </div>
      </div>

      {/* Metric KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card className="p-4 bg-white border border-slate-200 shadow-xs">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Total Bookings</span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">{counts.total}</span>
          <span className="text-xs text-slate-500 font-medium">Lifetime assigned</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-xs">
          <span className="text-[11px] font-bold text-sky-600 uppercase tracking-wider block">Scheduled / Upcoming</span>
          <span className="text-2xl font-black text-sky-700 mt-1 block">{counts.upcoming}</span>
          <span className="text-xs text-slate-500 font-medium">Ready for dispatch</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-xs">
          <span className="text-[11px] font-bold text-emerald-600 uppercase tracking-wider block">Active / On Trip</span>
          <span className="text-2xl font-black text-emerald-700 mt-1 block">{counts.inProgress}</span>
          <span className="text-xs text-slate-500 font-medium">Currently in transit</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-xs">
          <span className="text-[11px] font-bold text-indigo-600 uppercase tracking-wider block">Completed</span>
          <span className="text-2xl font-black text-indigo-700 mt-1 block">{counts.completed}</span>
          <span className="text-xs text-slate-500 font-medium">Fulfilled & settled</span>
        </Card>
      </div>

      {/* Tabs & Search Bar */}
      <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          {/* Segmented Filter Tabs */}
          <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
            {[
              { key: 'all', label: 'All Bookings', count: counts.total },
              { key: 'upcoming', label: 'Upcoming', count: counts.upcoming },
              { key: 'inprogress', label: 'In Progress', count: counts.inProgress },
              { key: 'completed', label: 'Completed', count: counts.completed },
              { key: 'cancelled', label: 'Cancelled', count: counts.cancelled },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key as any)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                  activeTab === t.key
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{t.label}</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                  activeTab === t.key ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                  {t.count}
                </span>
              </button>
            ))}
          </div>

          {/* Search Input */}
          <div className="w-full md:w-72">
            <Input
              type="search"
              placeholder="Search booking #, customer, car..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="text-xs h-9"
            />
          </div>
        </div>

        {/* Bookings Table / Card List */}
        {filteredBookings.length === 0 ? (
          <div className="p-12 text-center bg-slate-50 rounded-xl border border-dashed border-slate-300">
            <span className="text-4xl block mb-2">📦</span>
            <h3 className="text-base font-bold text-slate-800">No Bookings Found</h3>
            <p className="text-xs text-slate-500 mt-1">
              {searchQuery ? 'Try clearing your search query.' : `No ${activeTab} reservations currently assigned.`}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredBookings.map((b: any) => {
              const pickup = b.pickupLocation || b.trip?.pickup || 'Pickup Location';
              const drop = b.dropoffLocation || b.trip?.drop || 'Destination';
              const carName = b.vehicleName || (b.vehicle ? `${b.vehicle.make} ${b.vehicle.model}` : 'Assigned Car');
              const plate = b.plateNumber || b.vehicle?.registrationNumber || 'TS-09-XX-XXXX';
              const custName = b.customerName || b.customer?.name || 'Customer';
              const custPhone = b.customerPhone || b.customer?.phone || '';
              const dateStr = b.scheduledAt
                ? new Date(b.scheduledAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                : 'Flexible Schedule';

              return (
                <div
                  key={b._id || b.bookingNumber}
                  className="p-4 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 transition-all shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-black px-2 py-0.5 bg-slate-900 text-white rounded">
                        {b.bookingNumber}
                      </span>
                      <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${getStatusBadge(b.status)}`}>
                        {b.status || 'Assigned'}
                      </span>
                      <span className="text-xs text-slate-500 font-medium">
                        🕒 {dateStr}
                      </span>
                      {b.bookingType && (
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded">
                          {b.bookingType}
                        </span>
                      )}
                    </div>

                    {/* Route Details */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="flex items-start gap-1.5">
                        <span className="text-emerald-600 font-bold">🟢</span>
                        <div>
                          <span className="text-slate-500 text-[10px] uppercase font-bold block">Pickup</span>
                          <span className="font-semibold text-slate-900">{pickup}</span>
                        </div>
                      </div>

                      <div className="flex items-start gap-1.5">
                        <span className="text-rose-600 font-bold">🔴</span>
                        <div>
                          <span className="text-slate-500 text-[10px] uppercase font-bold block">Dropoff</span>
                          <span className="font-semibold text-slate-900">{drop}</span>
                        </div>
                      </div>
                    </div>

                    {/* Vehicle & Customer line */}
                    <div className="flex flex-wrap items-center gap-4 text-xs pt-1 border-t border-slate-200/60 text-slate-600">
                      <span>👤 <strong className="text-slate-900">{custName}</strong> {custPhone && `(${custPhone})`}</span>
                      <span>🚘 <strong className="text-slate-900">{carName}</strong> ({plate})</span>
                      {b.paymentSummary?.balance !== undefined && (
                        <span>
                          💰 Balance: <strong className={b.paymentSummary.balance > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                            {inr(b.paymentSummary.balance)}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Operational Action Buttons */}
                  <div className="flex flex-wrap lg:flex-col items-stretch sm:items-center gap-2 shrink-0">
                    <Button
                      onClick={() => setSelectedBooking(b)}
                      className="bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 text-xs font-bold"
                    >
                      🔍 Trip Dossier
                    </Button>

                    <Button
                      onClick={() => navigate('/driver/duty')}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs"
                    >
                      ⚡ Duty HUD &rarr;
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* MODAL: Full Booking Inspection Dossier */}
      <Modal
        open={selectedBooking !== null}
        onClose={() => setSelectedBooking(null)}
        title={`Trip Dossier — #${selectedBooking?.bookingNumber}`}
      >
        {selectedBooking && (
          <div className="space-y-4 text-xs text-slate-800">
            {/* Header Status Card */}
            <div className="bg-slate-900 text-white p-4 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-xs text-slate-400 block font-mono">BOOKING REFERENCE</span>
                <span className="text-base font-black">{selectedBooking.bookingNumber}</span>
              </div>
              <span className={`text-xs font-bold px-3 py-1 rounded-full border ${getStatusBadge(selectedBooking.status)}`}>
                {selectedBooking.status}
              </span>
            </div>

            {/* Customer Details */}
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
              <span className="font-bold text-slate-900 block text-xs border-b border-slate-200 pb-1">
                👤 Passenger & Contact Details
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-slate-500 block text-[10px]">Passenger Name</span>
                  <span className="font-bold text-slate-900">{selectedBooking.customerName || selectedBooking.customer?.name || 'Valued Customer'}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Phone Number</span>
                  {selectedBooking.customerPhone || selectedBooking.customer?.phone ? (
                    <a
                      href={`tel:${selectedBooking.customerPhone || selectedBooking.customer?.phone}`}
                      className="font-bold text-indigo-600 hover:underline inline-flex items-center gap-1"
                    >
                      📞 {selectedBooking.customerPhone || selectedBooking.customer?.phone}
                    </a>
                  ) : (
                    <span>—</span>
                  )}
                </div>
                {selectedBooking.customer?.corporateGst && (
                  <div className="col-span-2">
                    <span className="text-slate-500 block text-[10px]">Corporate Account / GSTIN</span>
                    <span className="font-mono font-bold text-slate-800">{selectedBooking.customer.corporateGst}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Route & Schedule */}
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
              <span className="font-bold text-slate-900 block text-xs border-b border-slate-200 pb-1">
                📍 Route & Timing
              </span>
              <div className="space-y-2">
                <div>
                  <span className="text-slate-500 block text-[10px]">Scheduled Pickup Time</span>
                  <span className="font-bold text-slate-900">
                    {selectedBooking.scheduledAt ? new Date(selectedBooking.scheduledAt).toLocaleString() : 'Flexible'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Pickup Location</span>
                  <span className="font-semibold text-slate-900 block">{selectedBooking.pickupLocation || selectedBooking.trip?.pickup}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Drop Destination</span>
                  <span className="font-semibold text-slate-900 block">{selectedBooking.dropoffLocation || selectedBooking.trip?.drop}</span>
                </div>
              </div>
            </div>

            {/* Assigned Vehicle */}
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
              <span className="font-bold text-slate-900 block text-xs border-b border-slate-200 pb-1">
                🚘 Allocated Fleet Vehicle
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-slate-500 block text-[10px]">Make & Model</span>
                  <span className="font-bold text-slate-900">
                    {selectedBooking.vehicleName || (selectedBooking.vehicle ? `${selectedBooking.vehicle.make} ${selectedBooking.vehicle.model}` : 'Assigned Fleet Car')}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Registration Plate</span>
                  <span className="font-mono font-bold text-slate-900">
                    {selectedBooking.plateNumber || selectedBooking.vehicle?.registrationNumber || 'TS-09-EX-1001'}
                  </span>
                </div>
              </div>
            </div>

            {/* Footer Action Buttons */}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <Button variant="ghost" onClick={() => setSelectedBooking(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  setSelectedBooking(null);
                  navigate('/driver/inspection');
                }}
                className="bg-slate-800 hover:bg-slate-700 text-white font-bold"
              >
                📋 Pre-Trip Checklist
              </Button>
              <Button
                onClick={() => {
                  setSelectedBooking(null);
                  navigate('/driver/duty');
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs"
              >
                🚀 Open Live Duty Console
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
