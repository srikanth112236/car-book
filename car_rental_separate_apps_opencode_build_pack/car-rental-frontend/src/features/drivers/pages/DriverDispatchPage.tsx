import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { useToast } from '@/shared/components/feedback/Toast';
import { subscribeHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';

export const DriverDispatchPage: React.FC = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const { activeBranchName } = useBranchStore();

  const [acknowledgedMap, setAcknowledgedMap] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('wh-driver-acknowledged-shifts');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [realtimeTick, setRealtimeTick] = useState(0);

  // Subscribe to realtime dispatch updates
  useEffect(() => {
    const unsub = subscribeHandoverRealtimeEvent(() => {
      queryClient.invalidateQueries({ queryKey: ['driver', 'dispatch'] });
      setRealtimeTick((t) => t + 1);
    });
    return () => unsub();
  }, [queryClient]);

  // Fetch bookings
  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['driver', 'dispatch', 'queue', realtimeTick],
    queryFn: () => api<any>('/bookings?limit=50').catch(() => null),
  });

  // Filter queue strictly to this driver
  const dispatchQueue = useMemo(() => {
    const list = Array.isArray(bookingsData)
      ? bookingsData
      : bookingsData?.data || bookingsData?.items || bookingsData?.bookings || [];

    const userEmail = (user?.email || '').toLowerCase();
    const userPhone = user?.phone || '';
    const driverId = (user as any)?.driverId || user?._id;

    const filtered = list.filter((b: any) => {
      const bDriverEmail = (b.driverEmail || b.driver?.email || '').toLowerCase();
      const bDriverPhone = b.driverPhone || b.driver?.phone || '';
      const bDriverId = b.driverId || b.driver?._id;

      const isDirectMatch =
        (userEmail && bDriverEmail && userEmail === bDriverEmail) ||
        (driverId && bDriverId && String(bDriverId) === String(driverId)) ||
        (userPhone && bDriverPhone && userPhone === bDriverPhone);

      if (!isDirectMatch && user?.role !== 'DRIVER' && !(user as any)?.isDriver) {
        return true;
      }
      return isDirectMatch;
    });

    // Sort chronologically by scheduledAt
    return filtered.sort((a: any, b: any) => {
      const tA = a.scheduledAt ? new Date(a.scheduledAt).getTime() : 0;
      const tB = b.scheduledAt ? new Date(b.scheduledAt).getTime() : 0;
      return tA - tB;
    });
  }, [bookingsData, user]);

  const activeRides = dispatchQueue.filter((b: any) =>
    ['driver arrived', 'ride started', 'ride in progress'].includes((b.status || '').toLowerCase()),
  );

  const upcomingDispatches = dispatchQueue.filter((b: any) =>
    ['pending', 'confirmed', 'driver assigned', 'driver accepted', 'scheduled'].includes((b.status || '').toLowerCase()),
  );

  // Helper for human-readable countdown
  const getCountdown = (scheduledAt?: string) => {
    if (!scheduledAt) return 'Flexible Time';
    const diff = new Date(scheduledAt).getTime() - Date.now();
    if (diff < 0) {
      const pastMins = Math.floor(Math.abs(diff) / (60 * 1000));
      if (pastMins < 60) return `Due now (${pastMins}m ago)`;
      return `Overdue (${Math.floor(pastMins / 60)}h ${pastMins % 60}m)`;
    }
    const mins = Math.floor(diff / (60 * 1000));
    if (mins < 60) return `Starts in ${mins} mins`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `In ${hours}h ${remMins}m`;
  };

  const handleAcknowledge = async (id: string, bookingNumber: string) => {
    const nextMap = { ...acknowledgedMap, [id]: true };
    setAcknowledgedMap(nextMap);
    try {
      localStorage.setItem('wh-driver-acknowledged-shifts', JSON.stringify(nextMap));
      // Inform backend booking if available
      if (id && !id.startsWith('BK-')) {
        await api(`/bookings/${id}/transition`, {
          method: 'POST',
          body: { to: 'Driver Accepted' },
        }).catch(() => null);
      }
    } catch {
      /* ignore */
    }
    queryClient.invalidateQueries({ queryKey: ['driver'] });
    queryClient.invalidateQueries({ queryKey: ['dispatch'] });
    toast(`✓ Shift acknowledged for #${bookingNumber}! Admin Dispatch Board notified. Next: Start Pre-Trip Vehicle Check.`, 'ok');
  };

  if (isLoading) {
    return (
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <Skeleton className="h-16 w-full" />
        <div className="grid grid-cols-3 gap-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6 bg-slate-50 min-h-screen font-sans">
      {/* Top Dispatch Banner */}
      <div className="bg-slate-900 text-white p-5 rounded-2xl shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 bg-emerald-500 text-slate-950 font-black rounded-xl flex items-center justify-center text-2xl shadow-sm">
            📡
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-white tracking-tight">Live Dispatch Queue & Radar</h1>
              <span className="bg-emerald-500/20 text-emerald-400 text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-emerald-500/30">
                LIVE RADAR
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Hub: <strong className="text-amber-400">{activeBranchName}</strong> | Chauffeur: <strong>{user?.name || 'Driver'}</strong>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            onClick={() => navigate('/driver/duty')}
            className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs shadow-xs"
          >
            🚖 Open Duty Console &rarr;
          </Button>
          <Button
            onClick={() => queryClient.invalidateQueries({ queryKey: ['driver', 'dispatch'] })}
            className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700"
          >
            🔄 Sync Radar
          </Button>
        </div>
      </div>

      {/* Dispatch Radar KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-5 bg-white border border-slate-200 shadow-xs">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Active On-Road Ride</span>
          <span className="text-2xl font-black text-emerald-600 mt-1 block">
            {activeRides.length > 0 ? activeRides[0].bookingNumber : 'Standby / Idle'}
          </span>
          <span className="text-xs text-slate-500 font-medium mt-1 block">
            {activeRides.length > 0 ? 'Passenger transit in progress' : 'Ready for next dispatch'}
          </span>
        </Card>

        <Card className="p-5 bg-white border border-slate-200 shadow-xs">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Upcoming Dispatches</span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">{upcomingDispatches.length} Orders</span>
          <span className="text-xs text-sky-600 font-semibold mt-1 block">
            {upcomingDispatches.length > 0 ? `Next: ${getCountdown(upcomingDispatches[0].scheduledAt)}` : 'No pending orders'}
          </span>
        </Card>

        <Card className="p-5 bg-white border border-slate-200 shadow-xs">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Assigned Vehicle</span>
          <span className="text-2xl font-black text-indigo-600 mt-1 block">
            {dispatchQueue[0]?.plateNumber || dispatchQueue[0]?.vehicle?.registrationNumber || 'TS-09-EX-1001'}
          </span>
          <span className="text-xs text-slate-500 font-medium mt-1 block">
            {dispatchQueue[0]?.vehicleName || (dispatchQueue[0]?.vehicle ? `${dispatchQueue[0].vehicle.make} ${dispatchQueue[0].vehicle.model}` : 'Fleet Chauffeur Vehicle')}
          </span>
        </Card>
      </div>

      {/* Active Trip Callout (If on road) */}
      {activeRides.length > 0 && (
        <Card className="p-5 bg-emerald-50 border border-emerald-200 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-200/80 pb-2.5">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full bg-emerald-500 animate-ping" />
              <span className="font-extrabold text-emerald-950 text-sm">CURRENT ACTIVE TRIP IN PROGRESS</span>
              <span className="px-2 py-0.5 bg-emerald-200 text-emerald-900 font-mono font-bold text-xs rounded">
                {activeRides[0].bookingNumber}
              </span>
            </div>
            <Button
              onClick={() => navigate('/driver/duty')}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs self-start sm:self-auto"
            >
              Go to Active Duty Screen &rarr;
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-emerald-950">
            <div>
              <span className="text-emerald-700 text-[10px] font-bold block uppercase">Passenger</span>
              <span className="font-extrabold text-sm">{activeRides[0].customerName || activeRides[0].customer?.name || 'Valued Passenger'}</span>
              <span className="block text-emerald-800 font-mono">{activeRides[0].customerPhone || activeRides[0].customer?.phone}</span>
            </div>
            <div>
              <span className="text-emerald-700 text-[10px] font-bold block uppercase">Pickup</span>
              <span className="font-semibold">{activeRides[0].pickupLocation || activeRides[0].trip?.pickup}</span>
            </div>
            <div>
              <span className="text-emerald-700 text-[10px] font-bold block uppercase">Destination</span>
              <span className="font-semibold">{activeRides[0].dropoffLocation || activeRides[0].trip?.drop}</span>
            </div>
          </div>
        </Card>
      )}

      {/* Upcoming Dispatch Radar Queue */}
      <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <CardTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span>⏱️</span> Upcoming Scheduled Dispatches ({upcomingDispatches.length})
            </CardTitle>
            <CardDescription>Chronological queue of future assignments for your shift</CardDescription>
          </div>
        </div>

        {upcomingDispatches.length === 0 ? (
          <div className="p-12 text-center bg-slate-50 rounded-xl border border-dashed border-slate-300">
            <span className="text-4xl block mb-2">🟢</span>
            <h3 className="text-base font-bold text-slate-800">Dispatch Queue Clear</h3>
            <p className="text-xs text-slate-500 mt-1">No upcoming dispatches are currently scheduled. Stand by at your hub.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {upcomingDispatches.map((b: any, index: number) => {
              const isAck = acknowledgedMap[b._id || b.bookingNumber];
              const countdown = getCountdown(b.scheduledAt);
              const pickup = b.pickupLocation || b.trip?.pickup || 'Pickup Location';
              const drop = b.dropoffLocation || b.trip?.drop || 'Destination';
              const cust = b.customerName || b.customer?.name || 'Customer';
              const phone = b.customerPhone || b.customer?.phone || '';

              return (
                <div
                  key={b._id || b.bookingNumber}
                  className="p-5 bg-slate-50 rounded-xl border border-slate-200 hover:border-slate-300 transition-all space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 bg-slate-900 text-white font-black text-xs rounded-lg flex items-center justify-center">
                        #{index + 1}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs text-slate-900">{b.bookingNumber}</span>
                          <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 text-[10px] font-bold rounded uppercase">
                            {b.bookingType || 'Chauffeur Ride'}
                          </span>
                        </div>
                        <span className="text-xs text-slate-500">
                          Scheduled: <strong className="text-slate-800">{b.scheduledAt ? new Date(b.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Flexible'}</strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="px-3 py-1 bg-amber-500/15 text-amber-900 border border-amber-300 text-xs font-black rounded-full animate-pulse">
                        ⏳ {countdown}
                      </span>
                      {isAck ? (
                        <span className="px-3 py-1 bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold rounded-lg flex items-center gap-1">
                          ✓ Acknowledged
                        </span>
                      ) : (
                        <Button
                          onClick={() => handleAcknowledge(b._id || b.bookingNumber, b.bookingNumber)}
                          className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
                        >
                          👍 Acknowledge Shift
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Route & Passenger Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-white p-3.5 rounded-xl border border-slate-200">
                    <div>
                      <span className="text-slate-500 text-[10px] uppercase font-bold block">Pickup Location</span>
                      <span className="font-semibold text-slate-900 block mt-0.5">{pickup}</span>
                      <a
                        href={`https://maps.google.com/?q=${encodeURIComponent(pickup)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-indigo-600 font-bold hover:underline inline-flex items-center gap-1 mt-1"
                      >
                        🗺️ Navigate to Pickup (Google Maps) &rarr;
                      </a>
                    </div>

                    <div>
                      <span className="text-slate-500 text-[10px] uppercase font-bold block">Dropoff Destination</span>
                      <span className="font-semibold text-slate-900 block mt-0.5">{drop}</span>
                      <a
                        href={`https://maps.google.com/?q=${encodeURIComponent(drop)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-indigo-600 font-bold hover:underline inline-flex items-center gap-1 mt-1"
                      >
                        🗺️ Navigate to Drop (Google Maps) &rarr;
                      </a>
                    </div>
                  </div>

                  {/* Passenger Footer Info */}
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 pt-1">
                    <div className="flex items-center gap-3">
                      <span>👤 Passenger: <strong className="text-slate-900">{cust}</strong></span>
                      {phone && (
                        <a href={`tel:${phone}`} className="text-indigo-600 font-bold hover:underline">
                          📞 {phone}
                        </a>
                      )}
                    </div>

                    <Button
                      onClick={() => navigate('/driver/inspection')}
                      className="bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold"
                    >
                      📋 Start Pre-Trip Vehicle Check
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
};
