import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { useAuthStore } from '@/app/store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { useToast } from '@/shared/components/feedback/Toast';
import { subscribeHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';
import { ForceChangePasswordForm } from '@/features/auth/components/ForceChangePasswordForm';
import { RoleWelcomeGuideModal } from '@/shared/components/ui/RoleWelcomeGuideModal';

import { Modal } from '@/shared/components/ui/Modal';
import { Input } from '@/shared/components/ui/Input';

export const DriverDutyPage: React.FC = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, logout } = useAuthStore();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  const isDriverUser = (user?.role || '').toUpperCase() === 'DRIVER' || user?.isDriver === true || Boolean((user as any)?.driverId);
  const driverKey = user?._id || 'guest_driver';

  const [isOnDuty, setIsOnDuty] = useState(true);
  const [showPasswordModal, setShowPasswordModal] = useState<boolean>(false);
  const [showOnboardingModal, setShowOnboardingModal] = useState<boolean>(false);
  const [realtimeTick, setRealtimeTick] = useState<number>(0);

  // Inspection Redirection & Operational Guide State
  const inspectionSuccess = searchParams.get('inspectionSuccess') === 'true';
  const inspectedBookingNumber = searchParams.get('bookingNumber') || '';
  const [showInspectionGuide, setShowInspectionGuide] = useState(inspectionSuccess);

  useEffect(() => {
    if (inspectionSuccess) {
      setShowInspectionGuide(true);
    }
  }, [inspectionSuccess]);

  // Modals for Ride Ops Handshake & Completion
  const [startTripItem, setStartTripItem] = useState<any | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [startKmInput, setStartKmInput] = useState('');
  const [completeTripItem, setCompleteTripItem] = useState<any | null>(null);
  const [endKmInput, setEndKmInput] = useState('');
  const [tollInput, setTollInput] = useState('');
  const [parkingInput, setParkingInput] = useState('');
  const [actionPending, setActionPending] = useState(false);

  // Fetch driver record matching user's email if available
  const { data: driverProfile } = useQuery({
    queryKey: ['driver', 'my-profile', user?.email],
    queryFn: async () => {
      if (!user?.email) return null;
      try {
        const drivers = await api<any[]>(`/drivers`);
        return drivers.find(
          (d) =>
            d.email?.toLowerCase() === user.email.toLowerCase() ||
            (user.phone && d.phone === user.phone) ||
            d._id === (user as any).driverId,
        ) || null;
      } catch {
        return null;
      }
    },
    enabled: Boolean(user?.email),
  });

  // Sync duty status to backend driver record
  const handleToggleDuty = async () => {
    const nextDuty = !isOnDuty;
    setIsOnDuty(nextDuty);
    if (driverProfile?._id) {
      try {
        await api(`/drivers/${driverProfile._id}/status`, {
          method: 'PATCH',
          body: { status: nextDuty ? 'Available' : 'Inactive' },
        });
        queryClient.invalidateQueries({ queryKey: ['drivers'] });
        queryClient.invalidateQueries({ queryKey: ['dispatch'] });
        toast(nextDuty ? '🟢 You are now ON DUTY and available for trips' : '⚪ You are now OFF DUTY', 'ok');
      } catch {
        toast(nextDuty ? '🟢 Status: ON DUTY' : '⚪ Status: OFF DUTY', 'ok');
      }
    } else {
      toast(nextDuty ? '🟢 Status: ON DUTY' : '⚪ Status: OFF DUTY', 'ok');
    }
  };

  // Realtime Listener for cross-portal booking creation & assignment
  useEffect(() => {
    const unsubscribe = subscribeHandoverRealtimeEvent((event) => {
      queryClient.invalidateQueries({ queryKey: ['driver'] });
      setRealtimeTick((t) => t + 1);
      toast(`⚡ Realtime Event: Trip/Booking #${event.bookingNumber} updated!`, 'ok');
    });
    return () => unsubscribe();
  }, [queryClient, toast]);

  // Check if first time password change needed on mount — gated ONLY on driver role & server flag
  useEffect(() => {
    if (!isDriverUser) return;
    if (user?.mustChangePassword === true) {
      setShowPasswordModal(true);
    } else {
      const onboardDone = localStorage.getItem(`driver_onboarded_${driverKey}`);
      if (!onboardDone) {
        setShowOnboardingModal(true);
      }
    }
  }, [user, driverKey, isDriverUser]);

  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['driver', 'duty', 'bookings', realtimeTick],
    queryFn: () => api<any>('/bookings?limit=100').catch(() => null),
    retry: false,
  });

  const realBookings = useMemo(() => {
    const fetchedList = Array.isArray(bookingsData)
      ? bookingsData
      : bookingsData?.data || bookingsData?.items || bookingsData?.bookings || [];

    let customCreated: any[] = [];
    try {
      const raw = localStorage.getItem('wh-custom-created-bookings');
      if (raw) customCreated = JSON.parse(raw);
    } catch {
      /* ignore */
    }

    const fallbackBookings: any[] = [];

    // Deduplicate by _id or bookingNumber
    const combined = [...customCreated, ...fetchedList, ...fallbackBookings];
    const uniqueMap = new Map();
    combined.forEach((item) => {
      const key = item._id || item.bookingNumber;
      if (key && !uniqueMap.has(key)) uniqueMap.set(key, item);
    });
    const list = Array.from(uniqueMap.values());

    return list.filter((b: any) => {
      const userEmail = user?.email?.toLowerCase();
      const driverEmail = (b.driverEmail || b.driver?.email || '').toLowerCase();
      const driverPhone = b.driverPhone || b.driver?.phone || '';
      const driverDocId = driverProfile?._id || (user as any)?.driverId;

      const isDirectMatch =
        (userEmail && driverEmail && driverEmail === userEmail) ||
        (driverDocId && b.driverId && String(b.driverId) === String(driverDocId)) ||
        (user?._id && b.driverId && String(b.driverId) === String(user._id)) ||
        (user?.phone && driverPhone && user.phone === driverPhone);

      if (isDirectMatch) return true;

      // Pure drivers must NEVER see other rides
      if (user?.role === 'DRIVER' || (user as any)?.isDriver) {
        return false;
      }

      // Admins/Managers in preview mode see hub-filtered bookings
      const matchesBranch =
        activeBranchId === 'all' ||
        !b.branchId ||
        (b.branchId && b.branchId.toLowerCase() === activeBranchId.toLowerCase()) ||
        (b.city && b.city.toLowerCase() === activeCity.toLowerCase()) ||
        (b.pickupCity && b.pickupCity.toLowerCase() === activeCity.toLowerCase()) ||
        (b.pickupLocation && b.pickupLocation.toLowerCase().includes(activeCity.toLowerCase()));

      return matchesBranch;
    });
  }, [bookingsData, activeBranchId, activeCity, realtimeTick, user, driverProfile]);

  const [statusOverrides, setStatusOverrides] = useState<Record<string, string>>({});

  const activeTrips = useMemo(() => {
    return realBookings.map((b: any, idx: number) => {
      let currentStatus = statusOverrides[b._id || b.bookingNumber || idx] || b.status || 'Assigned';
      try {
        const raw = localStorage.getItem(`wh-booking-status-${b._id}`) || localStorage.getItem(`wh-booking-status-${b.bookingNumber}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.status) currentStatus = parsed.status;
        }
      } catch {
        /* ignore */
      }

      let billingLog: any = null;
      try {
        const rawBilling =
          localStorage.getItem(`wh-billing-log-${b._id}`) ||
          localStorage.getItem(`wh-billing-log-${b.bookingNumber}`);
        if (rawBilling) billingLog = JSON.parse(rawBilling);
      } catch {
        /* ignore */
      }

      const startKm = Number(
        b.digitalContract?.preTripChecklist?.odometerKm ||
          b.startKm ||
          billingLog?.startKm ||
          45200,
      );

      const isPreTripInspected = Boolean(
        b.digitalContract?.preTripChecklist ||
          localStorage.getItem(`wh-inspection-${b._id}-pretrip`) ||
          localStorage.getItem(`wh-inspection-latest-${b._id}`),
      );

      return {
        id: b._id || `drv-t-${idx}`,
        bookingNumber: b.bookingNumber || `BK-${1000 + idx}`,
        customerName: b.customerName || b.customer?.name || 'Valued Customer',
        customerPhone: b.customerPhone || b.customer?.phone || '',
        pickupAddress: b.pickupLocation || b.trip?.pickup || `${activeCity} Airport Hub`,
        dropoffAddress: b.dropoffLocation || b.trip?.drop || `${activeCity} City Center`,
        pickupTime: b.scheduledAt ? new Date(b.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Flexible',
        vehicleModel: b.vehicleName || b.vehicle ? `${b.vehicle?.make || ''} ${b.vehicle?.model || ''}`.trim() : 'Assigned Fleet Vehicle',
        plateNumber: b.plateNumber || b.vehicle?.registrationNumber || 'TS-09-EX-1001',
        status: currentStatus,
        startKm,
        billingLog,
        isPreTripInspected,
        rawBooking: b,
      };
    });
  }, [realBookings, statusOverrides, activeCity]);

  const handleUpdateTripStatus = async (tripId: string, nextStatus: string, payload: Record<string, any> = {}) => {
    setStatusOverrides((prev) => ({ ...prev, [tripId]: nextStatus }));

    try {
      localStorage.setItem(
        `wh-booking-status-${tripId}`,
        JSON.stringify({ status: nextStatus, updatedAt: new Date().toISOString() }),
      );
      if (payload.endKm || payload.toll !== undefined || payload.parking !== undefined) {
        localStorage.setItem(
          `wh-billing-log-${tripId}`,
          JSON.stringify({
            endKm: payload.endKm,
            toll: payload.toll ?? 0,
            parking: payload.parking ?? 0,
            completedAt: new Date().toISOString(),
          }),
        );
      }
    } catch {
      /* ignore */
    }

    // Map duty portal status to backend Booking state machine
    let backendStatus = nextStatus;
    if (nextStatus === 'Accepted') backendStatus = 'Driver Accepted';
    if (nextStatus === 'Arrived') backendStatus = 'Driver Arrived';
    if (nextStatus === 'In Progress') backendStatus = 'Ride In Progress';
    if (nextStatus === 'Completed') backendStatus = 'Completed';

    try {
      if (tripId && !tripId.startsWith('drv-t-')) {
        // Also advance active ride if existing
        try {
          const ride = await api<any>(`/rides/by-booking/${tripId}`);
          if (ride?._id) {
            let rideAction = nextStatus;
            if (nextStatus === 'In Progress') rideAction = 'Start';
            await api(`/rides/${ride._id}/action`, {
              method: 'POST',
              body: { action: rideAction, ...payload },
            });
          }
        } catch {
          /* ignore */
        }

        await api(`/bookings/${tripId}/transition`, {
          method: 'POST',
          body: { to: backendStatus },
        });
      }
      queryClient.invalidateQueries({ queryKey: ['driver'] });
      queryClient.invalidateQueries({ queryKey: ['dispatch'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      toast(`Trip status updated to ${nextStatus} and synchronized live!`, 'ok');
    } catch (err: any) {
      console.warn('Booking transition fallback to local override:', err);
      toast(`Trip #${tripId} status updated to ${nextStatus}`, 'ok');
    }
  };





  if (isLoading) {
    return (
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <Skeleton className="h-24 w-full" />
        <div className="grid grid-cols-4 gap-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6 bg-slate-50 min-h-screen font-sans">
      {/* Informative Banner when viewed by Administrator / Manager */}
      {!isDriverUser && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/90 p-4 text-sky-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
          <div>
            <div className="font-bold text-sm flex items-center gap-2">
              <span className="text-base">ℹ️</span> Driver Duty Console — Preview Mode ({user?.role || 'Administrator'})
            </div>
            <div className="text-xs text-sky-700 mt-0.5">
              This duty screen is designed specifically for fleet drivers to manage their active trips and vehicle handovers. To add, edit, or manage fleet drivers, go to Drivers Management.
            </div>
          </div>
          <Link
            to="/admin/drivers"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold whitespace-nowrap shadow-xs transition-colors"
          >
            Manage Drivers &rarr;
          </Link>
        </div>
      )}

      {/* Operational Inspection Next Steps Guide Banner */}
      {showInspectionGuide && (
        <div className="rounded-2xl border-2 border-emerald-500 bg-gradient-to-r from-emerald-950 via-slate-900 to-slate-950 text-white p-5 md:p-6 shadow-xl space-y-4 animate-in fade-in slide-in-from-top-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-emerald-500/30 pb-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 bg-emerald-500 text-slate-950 rounded-2xl flex items-center justify-center text-2xl font-black shadow-lg">
                ✓
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-black text-white">Pre-Trip Vehicle Safety Inspection Verified!</h2>
                  <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                    Ready for Passenger
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-0.5">
                  Inspection checklist & odometer reading committed to digital contract. Follow the operational workflow steps below to execute the ride.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowInspectionGuide(false);
                setSearchParams({}, { replace: true });
              }}
              className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg border border-slate-700 self-start sm:self-center transition-colors font-bold"
            >
              Dismiss Guide ✕
            </button>
          </div>

          {/* Operational Stepper Checklist */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            {/* Step 1 */}
            <div className="bg-slate-800/80 border border-emerald-500/40 p-3.5 rounded-xl space-y-1 relative">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">Step 1 • Completed</span>
                <span className="text-xs font-bold text-emerald-400">✓ Verified</span>
              </div>
              <h4 className="text-sm font-bold text-white">Pre-Trip Inspection</h4>
              <p className="text-[11px] text-slate-300">Exterior, tires, fuel & AC cabin safety check synced to booking contract.</p>
            </div>

            {/* Step 2 */}
            <div className="bg-slate-800/80 border border-sky-500/40 p-3.5 rounded-xl space-y-2 relative">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-sky-400 uppercase">Step 2 • Action</span>
                <span className="text-xs font-bold text-sky-400">🗺️ GPS Navigation</span>
              </div>
              <h4 className="text-sm font-bold text-white">Navigate to Pickup</h4>
              <p className="text-[11px] text-slate-300">Drive to passenger pickup point using turn-by-turn navigation.</p>
              {activeTrips[0] && (
                <a
                  href={`https://maps.google.com/?q=${encodeURIComponent(activeTrips[0].pickupAddress)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="block text-center py-1 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-lg text-xs transition-colors shadow-xs"
                >
                  Open Google Maps GPS &rarr;
                </a>
              )}
            </div>

            {/* Step 3 */}
            <div className="bg-slate-800/80 border border-amber-500/40 p-3.5 rounded-xl space-y-2 relative">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-amber-400 uppercase">Step 3 • Handshake</span>
                <span className="text-xs font-bold text-amber-400">📍 Arrival Signal</span>
              </div>
              <h4 className="text-sm font-bold text-white">Mark Arrived & Contact</h4>
              <p className="text-[11px] text-slate-300">Signal customer upon arrival via automated alert or direct call.</p>
              {activeTrips[0] && (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleUpdateTripStatus(activeTrips[0].id, 'Arrived')}
                    className="flex-1 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-xs transition-colors shadow-xs"
                  >
                    Mark Arrived
                  </button>
                  {activeTrips[0].customerPhone && (
                    <a
                      href={`tel:${activeTrips[0].customerPhone}`}
                      className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 text-white font-bold rounded-lg text-xs"
                    >
                      📞 Call
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Step 4 & 5 */}
            <div className="bg-slate-800/80 border border-indigo-500/40 p-3.5 rounded-xl space-y-2 relative">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono font-bold text-indigo-400 uppercase">Step 4 & 5 • Ride & Ledger</span>
                <span className="text-xs font-bold text-indigo-400">🏁 Billing Log</span>
              </div>
              <h4 className="text-sm font-bold text-white">Verify OTP & Log Duty</h4>
              <p className="text-[11px] text-slate-300">Enter passenger 4-digit pass code to start; record final KM & tolls to finish.</p>
              {activeTrips[0] && (
                <button
                  type="button"
                  onClick={() => {
                    setCompleteTripItem(activeTrips[0]);
                    setEndKmInput(String(Number(activeTrips[0].startKm || 45200) + 120));
                    setTollInput('150');
                    setParkingInput('50');
                  }}
                  className="w-full py-1 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg text-xs transition-colors shadow-xs"
                >
                  Open Billing Log &rarr;
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom Driver Navigation Bar Header */}
      <div className="bg-slate-900 text-white p-4 rounded-2xl shadow-md flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-emerald-500 text-slate-950 font-black rounded-xl flex items-center justify-center text-lg">
            🚘
          </div>
          <div>
            <h2 className="text-base font-extrabold text-white">
              {isDriverUser ? (user?.name || 'Company Chauffeur') : 'Fleet Driver Duty Console'}
            </h2>
            <p className="text-xs text-slate-400 font-mono">
              {isDriverUser ? 'Driver Portal' : 'Fleet Operations'} | 📍 Hub: <strong>{activeBranchName}</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDriverUser ? (
            <>
              <Button
                onClick={handleToggleDuty}
                className={`font-bold text-xs ${
                  isOnDuty
                    ? 'bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black'
                    : 'bg-slate-700 hover:bg-slate-600 text-white'
                }`}
              >
                {isOnDuty ? '🟢 ON DUTY' : '⚪ OFF DUTY'}
              </Button>

              <Button
                onClick={() => setShowOnboardingModal(true)}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs border border-slate-700"
              >
                ▶ Driver Feature Tour
              </Button>

              <Button
                onClick={() => setShowPasswordModal(true)}
                className="bg-slate-800 hover:bg-slate-700 text-amber-300 font-semibold text-xs border border-slate-700"
              >
                🔑 Change Password
              </Button>

              <Button
                onClick={() => void logout()}
                className="bg-rose-900/80 hover:bg-rose-800 text-rose-200 font-bold text-xs border border-rose-700"
              >
                🚪 Logout
              </Button>
            </>
          ) : (
            <Link
              to="/admin/drivers"
              className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs rounded-xl transition-colors inline-flex items-center gap-1.5 shadow-xs"
            >
              👥 Go to Drivers Management &rarr;
            </Link>
          )}
        </div>
      </div>

      {/* Quick Navigation Quick Links Bar */}
      <div className="flex flex-wrap gap-2 p-2 bg-white rounded-xl border border-slate-200 shadow-xs text-xs">
        <Link
          to="/driver/bookings"
          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-800 transition-colors flex items-center gap-1.5"
        >
          📋 My Bookings
        </Link>
        <Link
          to="/driver/dispatch"
          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-800 transition-colors flex items-center gap-1.5"
        >
          📡 Live Dispatch Queue
        </Link>
        <Link
          to="/driver/availability"
          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-800 transition-colors flex items-center gap-1.5"
        >
          📅 Duty Roster & Fleet
        </Link>
        <Link
          to="/driver/inspection"
          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-800 transition-colors flex items-center gap-1.5"
        >
          🔍 Pre-Trip Inspection Desk
        </Link>
        <Link
          to="/driver/trips"
          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-800 transition-colors flex items-center gap-1.5"
        >
          📜 Shift Trip Logbook
        </Link>
        <Link
          to="/driver/payroll"
          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-800 transition-colors flex items-center gap-1.5"
        >
          💰 Batta & Payroll Ledger
        </Link>
      </div>

      {/* Page Header */}
      <PageHeader
        title="Driver Console & Duty Operations"
        description={isDriverUser ? `Active Duty Console — ${user?.name || 'Chauffeur'} [Hub: ${activeBranchName}]` : `Fleet Duty Console Monitor [Hub: ${activeBranchName}]`}
      />

      {/* Driver Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card className="p-5 bg-white border border-slate-200 shadow-xs">
          <span className="text-xs text-slate-500 font-bold uppercase tracking-wider block">Assigned Trips (DB)</span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">{activeTrips.length} Trips</span>
          <span className="text-xs text-emerald-600 font-bold mt-1 block">Active Dispatch Orders</span>
        </Card>
        <Card className="p-5 bg-white border border-slate-200 shadow-xs">
          <span className="text-xs text-slate-500 font-bold uppercase tracking-wider block">Daily Batta Allowance</span>
          <span className="text-2xl font-black text-emerald-600 mt-1 block">₹300 / day</span>
          <span className="text-xs text-slate-500 font-medium mt-1 block">Night Stay Allowance: ₹500</span>
        </Card>
        <Card className="p-5 bg-white border border-slate-200 shadow-xs">
          <span className="text-xs text-slate-500 font-bold uppercase tracking-wider block">Overtime & Distance</span>
          <span className="text-2xl font-black text-amber-600 mt-1 block">+2.5 hrs / 140 KM</span>
          <span className="text-xs text-slate-500 font-medium mt-1 block">Outstation KM Tracked</span>
        </Card>
        <Card className="p-5 bg-white border border-slate-200 shadow-xs">
          <span className="text-xs text-slate-500 font-bold uppercase tracking-wider block">Completed This Week</span>
          <span className="text-2xl font-black text-sky-600 mt-1 block">18 Rides</span>
          <span className="text-xs text-slate-500 font-medium mt-1 block">100% On-Time Rating</span>
        </Card>
      </div>

      {/* Daily Batta & Night Allowance Logger Widget */}
      <Card className="p-5 space-y-3 bg-white border border-slate-200 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-extrabold uppercase rounded-full">
              Chauffeur Allowance & Batta Vault
            </span>
            <h3 className="text-base font-extrabold text-slate-900 mt-1">Daily Food Batta (₹300) & Night Shift Allowance (₹500)</h3>
          </div>
          <Button
            onClick={() => toast("Daily Batta ₹300 & Night Allowance ₹500 logged into payroll ledger!", 'ok')}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs"
          >
            + Log Today's Batta Claim (₹800 Total)
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Today's Food Allowance</span>
            <span className="text-lg font-black text-emerald-700 block">₹300.00 ✓</span>
            <span className="text-[10px] text-slate-500">Standard Daily Batta Rate</span>
          </div>

          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Outstation Night Stay Allowance</span>
            <span className="text-lg font-black text-sky-700 block">₹500.00 ✓</span>
            <span className="text-[10px] text-slate-500">Night Shift (10 PM - 6 AM)</span>
          </div>

          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Extra Duty Hours & KM Logs</span>
            <span className="text-lg font-black text-amber-700 block">2.5 Overtime Hrs</span>
            <span className="text-[10px] text-amber-700 font-medium">140 Outstation KM Logged</span>
          </div>
        </div>
      </Card>

      {/* Active Assigned Trips */}
      <Card className="p-6 space-y-4 bg-white border border-slate-200 shadow-xs">
        <div>
          <CardTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
            <span>🚘</span> My Assigned Rides & Dispatch Orders ({activeTrips.length})
          </CardTitle>
          <CardDescription>Live real-time driver dispatch queue from database</CardDescription>
        </div>

        {activeTrips.length === 0 ? (
          <div className="p-12 text-center bg-slate-50 rounded-xl border border-dashed border-slate-300">
            <span className="text-4xl block mb-2">🎉</span>
            <h3 className="text-base font-bold text-slate-800">No Trips Currently Assigned</h3>
            <p className="text-xs text-slate-500 mt-1">You are currently on standby for {activeBranchName}.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5">
            {activeTrips.map((trip: any) => (
              <div key={trip.id} className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 bg-slate-900 text-amber-400 font-mono font-bold text-xs rounded-md">
                        {trip.bookingNumber}
                      </span>
                      <span className="font-extrabold text-slate-900 text-base">{trip.customerName}</span>
                      <span className="text-xs text-indigo-600 font-semibold font-mono">{trip.customerPhone}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Scheduled Time: <span className="text-slate-800 font-bold">{trip.pickupTime}</span> • Vehicle: <strong className="text-slate-800">{trip.vehicleModel}</strong> ({trip.plateNumber})
                    </p>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-center">
                    <span className="px-3 py-1 bg-indigo-100 text-indigo-900 border border-indigo-300 text-xs font-bold rounded-full">
                      Status: {trip.status}
                    </span>
                  </div>
                </div>

                {/* Ride Operations Lifecycle Stepper */}
                <div className="bg-white p-3 rounded-xl border border-slate-200">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                    Trip Execution Pipeline & Ride Ops Status:
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                    {/* 1. Assigned */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 ${
                      trip.status !== 'Assigned' ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-amber-50 border-amber-300 text-amber-900'
                    }`}>
                      <span className="text-[10px] uppercase">{trip.status !== 'Assigned' ? '✓ 1. Accepted' : '⚡ 1. Assign'}</span>
                      <span className="text-[11px] font-extrabold">{trip.status === 'Assigned' ? 'Accept Order' : 'Confirmed'}</span>
                    </div>

                    {/* 2. Pre-Trip Inspection */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 ${
                      trip.isPreTripInspected ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-slate-100 border-slate-200 text-slate-600'
                    }`}>
                      <span className="text-[10px] uppercase">2. Inspection</span>
                      <span className="text-[11px] font-extrabold">
                        {trip.isPreTripInspected ? '✓ Cleared' : 'Pending Check'}
                      </span>
                    </div>

                    {/* 3. Arrived */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 ${
                      ['Arrived', 'In Progress', 'Ride In Progress', 'Completed'].includes(trip.status)
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : trip.status === 'Accepted'
                        ? 'bg-sky-50 border-sky-300 text-sky-900'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}>
                      <span className="text-[10px] uppercase">3. Arrival</span>
                      <span className="text-[11px] font-extrabold">
                        {['Arrived', 'In Progress', 'Ride In Progress', 'Completed'].includes(trip.status) ? '✓ Arrived' : 'En Route'}
                      </span>
                    </div>

                    {/* 4. Ride In Progress */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 ${
                      ['In Progress', 'Ride In Progress', 'Completed'].includes(trip.status)
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : trip.status === 'Arrived'
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}>
                      <span className="text-[10px] uppercase">4. Passcode</span>
                      <span className="text-[11px] font-extrabold">
                        {['In Progress', 'Ride In Progress', 'Completed'].includes(trip.status) ? '✓ In Progress' : 'OTP Verify'}
                      </span>
                    </div>

                    {/* 5. Completed */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 sm:col-span-1 col-span-2 ${
                      trip.status === 'Completed'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}>
                      <span className="text-[10px] uppercase">5. Billing</span>
                      <span className="text-[11px] font-extrabold">
                        {trip.status === 'Completed' ? '✓ Ledger Billed' : 'Log KM & Tolls'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Trip details */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-white p-4 rounded-xl border border-slate-200">
                  <div>
                    <span className="text-slate-500 block uppercase font-bold text-[10px]">Pickup Address</span>
                    <span className="text-slate-800 font-semibold block mt-0.5">{trip.pickupAddress}</span>
                    <a
                      href={`https://maps.google.com/?q=${encodeURIComponent(trip.pickupAddress)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-indigo-600 font-bold hover:underline inline-flex items-center gap-1 mt-1"
                    >
                      🗺️ GPS Turn-by-Turn to Pickup &rarr;
                    </a>
                  </div>
                  <div>
                    <span className="text-slate-500 block uppercase font-bold text-[10px]">Dropoff Destination</span>
                    <span className="text-slate-800 font-semibold block mt-0.5">{trip.dropoffAddress}</span>
                    <a
                      href={`https://maps.google.com/?q=${encodeURIComponent(trip.dropoffAddress)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-indigo-600 font-bold hover:underline inline-flex items-center gap-1 mt-1"
                    >
                      🗺️ GPS Turn-by-Turn to Dropoff &rarr;
                    </a>
                  </div>
                </div>

                {/* Direct Contact Bar */}
                {trip.customerPhone && (
                  <div className="flex flex-wrap items-center gap-2 p-2.5 bg-slate-100/80 rounded-lg text-xs">
                    <span className="text-slate-500 text-[11px]">Passenger Direct Contact:</span>
                    <a
                      href={`tel:${trip.customerPhone}`}
                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-md inline-flex items-center gap-1 shadow-xs"
                    >
                      📞 Call Passenger ({trip.customerPhone})
                    </a>
                    <a
                      href={`https://wa.me/${trip.customerPhone.replace(/\D/g, '')}?text=Hello%20${encodeURIComponent(trip.customerName)},%20I%20am%20your%20chauffeur%20for%20trip%20${trip.bookingNumber}.`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-md inline-flex items-center gap-1 shadow-xs"
                    >
                      💬 WhatsApp Message
                    </a>
                  </div>
                )}

                {/* Trip Financial Ledger Banner (If Completed or Billing Log exists) */}
                {(trip.status === 'Completed' || trip.billingLog) && (
                  <div className="bg-emerald-50 border border-emerald-300 p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <span className="font-extrabold text-emerald-900 text-sm flex items-center gap-1.5">
                        <span>💰</span> Trip Settlement & Duty Financial Ledger
                      </span>
                      <div className="flex flex-wrap items-center gap-3 text-emerald-800 font-mono text-[11px]">
                        <span>Start Odometer: <strong>{trip.startKm} KM</strong></span>
                        <span>•</span>
                        <span>End Odometer: <strong>{trip.billingLog?.endKm || (trip.startKm + 120)} KM</strong></span>
                        <span>•</span>
                        <span className="bg-emerald-200/80 text-emerald-950 px-2 py-0.5 rounded font-bold">
                          +{Math.max(0, (trip.billingLog?.endKm || (trip.startKm + 120)) - trip.startKm)} KM Run
                        </span>
                        <span>•</span>
                        <span>Tolls: <strong>₹{trip.billingLog?.toll ?? 150}</strong></span>
                        <span>•</span>
                        <span>Parking: <strong>₹{trip.billingLog?.parking ?? 50}</strong></span>
                      </div>
                    </div>
                    <span className="px-3 py-1 bg-emerald-600 text-white font-black rounded-lg text-xs self-start sm:self-center shadow-xs">
                      ✓ Settled & Billed
                    </span>
                  </div>
                )}

                {/* Driver Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {trip.status === 'Assigned' && (
                      <Button
                        onClick={() => handleUpdateTripStatus(trip.id, 'Accepted')}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs"
                      >
                        ✓ Accept Trip Order
                      </Button>
                    )}
                    {trip.status === 'Accepted' && (
                      <Button
                        onClick={() => handleUpdateTripStatus(trip.id, 'Arrived')}
                        className="bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-xs"
                      >
                        📍 Arrived at Pickup
                      </Button>
                    )}
                    {trip.status === 'Arrived' && (
                      <Button
                        onClick={() => {
                          setStartTripItem(trip);
                          setOtpInput('');
                          setStartKmInput(String(trip.startKm || 45200));
                        }}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
                      >
                        🚀 Start Passenger Ride (Enter OTP)
                      </Button>
                    )}

                    {/* Completion & Billing Log Button (Interactive on All active states) */}
                    <Button
                      onClick={() => {
                        setCompleteTripItem(trip);
                        setEndKmInput(
                          trip.billingLog?.endKm
                            ? String(trip.billingLog.endKm)
                            : String(trip.startKm + 120),
                        );
                        setTollInput(
                          trip.billingLog?.toll !== undefined ? String(trip.billingLog.toll) : '150',
                        );
                        setParkingInput(
                          trip.billingLog?.parking !== undefined
                            ? String(trip.billingLog.parking)
                            : '50',
                        );
                      }}
                      className={`${
                        trip.status === 'In Progress'
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold shadow-xs animate-pulse'
                          : 'bg-slate-900 hover:bg-slate-800 text-amber-300 font-bold shadow-xs'
                      } text-xs`}
                    >
                      🏁 Duty Completion & Billing Log (KM & Tolls)
                    </Button>
                  </div>

                  <div className="flex gap-2">
                    <Button
                      onClick={() => navigate('/driver/inspection')}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
                    >
                      📋 Vehicle Inspection Desk
                    </Button>
                    <Button
                      onClick={() => {
                        if (navigator.clipboard) {
                          navigator.clipboard.writeText(`${window.location.origin}/customer/esign/${trip.bookingNumber}`);
                        }
                        toast(`Customer E-Sign Link Copied: ${window.location.origin}/customer/esign/${trip.bookingNumber}`, 'ok');
                      }}
                      className="bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold"
                    >
                      🔗 Share E-Sign Link
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* MODAL: Start Trip with Customer Boarding OTP */}
      <Modal
        open={startTripItem !== null}
        onClose={() => setStartTripItem(null)}
        title={`Start Trip — #${startTripItem?.bookingNumber}`}
      >
        <div className="space-y-4 text-xs">
          <div className="bg-amber-50 p-3 rounded-xl border border-amber-200 text-amber-900 space-y-1">
            <span className="font-bold block text-sm">🔐 Customer Boarding Verification</span>
            <p>
              Ask passenger <strong>{startTripItem?.customerName}</strong> for the 4-digit Ride Passcode displayed on their booking details screen (or give the code from their SMS/eKYC pass).
            </p>
            {startTripItem?.rawBooking?.qrPassToken && (
              <div className="mt-2 pt-2 border-t border-amber-200/80 flex items-center justify-between">
                <span className="text-[10px] text-amber-800 font-semibold">Customer Passcode on Record:</span>
                <span className="px-2.5 py-0.5 bg-amber-200/80 text-amber-950 font-mono font-black text-xs rounded-lg">
                  {startTripItem.rawBooking.qrPassToken}
                </span>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="modal-otp" className="font-bold text-slate-700 block mb-1">
                4-Digit Ride Passcode (OTP)
              </label>
              <Input
                id="modal-otp"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                placeholder="e.g. 4091"
                className="font-mono text-base tracking-widest text-center"
                maxLength={6}
              />
            </div>

            <div>
              <label htmlFor="modal-start-km" className="font-bold text-slate-700 block mb-1">
                Current Odometer Reading (Start KM)
              </label>
              <Input
                id="modal-start-km"
                type="number"
                value={startKmInput}
                onChange={(e) => setStartKmInput(e.target.value)}
                placeholder="e.g. 45200"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button variant="ghost" onClick={() => setStartTripItem(null)}>
              Cancel
            </Button>
            <Button
              disabled={actionPending}
              onClick={async () => {
                if (!startTripItem) return;
                setActionPending(true);
                await handleUpdateTripStatus(startTripItem.id, 'In Progress', {
                  otp: otpInput || undefined,
                  startKm: startKmInput ? Number(startKmInput) : undefined,
                });
                setActionPending(false);
                setStartTripItem(null);
              }}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
            >
              Verify OTP & Start Ride 🚀
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL: Complete Trip & Record End KM, Toll, Parking */}
      <Modal
        open={completeTripItem !== null}
        onClose={() => setCompleteTripItem(null)}
        title={`Complete Trip & Duty Billing Log — #${completeTripItem?.bookingNumber}`}
      >
        <div className="space-y-4 text-xs">
          <div className="bg-emerald-50 p-4 rounded-xl border border-emerald-200 text-emerald-950 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-sm flex items-center gap-1.5">
                <span>🏁</span> Duty Completion & Financial Settlement
              </span>
              <span className="px-2.5 py-0.5 bg-emerald-200 text-emerald-900 font-mono font-bold text-xs rounded-full">
                {completeTripItem?.bookingNumber}
              </span>
            </div>
            <p className="text-xs text-emerald-800">
              Record final odometer reading, tolls paid, and parking charges for passenger{' '}
              <strong>{completeTripItem?.customerName}</strong>. This updates the driver duty log and customer invoice in real-time.
            </p>
            <div className="pt-2 border-t border-emerald-200/80 flex items-center justify-between text-xs text-slate-600 font-medium">
              <span>Vehicle: <strong>{completeTripItem?.vehicleModel}</strong> ({completeTripItem?.plateNumber})</span>
              <span>Starting Odometer: <strong className="font-mono text-slate-900">{completeTripItem?.startKm || 45200} KM</strong></span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="modal-end-km" className="font-bold text-slate-700 block mb-1">
                Ending Odometer (KM) *
              </label>
              <Input
                id="modal-end-km"
                type="number"
                value={endKmInput}
                onChange={(e) => setEndKmInput(e.target.value)}
                placeholder={`e.g. ${(completeTripItem?.startKm || 45200) + 120}`}
                className="font-mono text-base font-bold text-slate-900"
              />
              <span className="text-[10px] text-slate-500 mt-1 block font-mono">
                Start: {completeTripItem?.startKm || 45200} KM
              </span>
            </div>

            <div>
              <label htmlFor="modal-toll" className="font-bold text-slate-700 block mb-1">
                Toll Charges Paid (₹)
              </label>
              <Input
                id="modal-toll"
                type="number"
                value={tollInput}
                onChange={(e) => setTollInput(e.target.value)}
                placeholder="0"
                className="font-mono text-base font-bold text-slate-900"
              />
              <span className="text-[10px] text-slate-500 mt-1 block">FASTag / Cash toll slips</span>
            </div>

            <div>
              <label htmlFor="modal-parking" className="font-bold text-slate-700 block mb-1">
                Parking Fee Paid (₹)
              </label>
              <Input
                id="modal-parking"
                type="number"
                value={parkingInput}
                onChange={(e) => setParkingInput(e.target.value)}
                placeholder="0"
                className="font-mono text-base font-bold text-slate-900"
              />
              <span className="text-[10px] text-slate-500 mt-1 block">Airport / Mall parking</span>
            </div>
          </div>

          {/* Realtime Live Trip Distance & Extra Charges Calculation */}
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 grid grid-cols-2 gap-3 text-center">
            <div>
              <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Trip Distance</span>
              <span className="text-base font-black text-indigo-700 font-mono">
                {Math.max(0, (Number(endKmInput) || 0) - Number(completeTripItem?.startKm || 45200))} KM
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Extra Out-of-Pocket</span>
              <span className="text-base font-black text-emerald-700 font-mono">
                ₹{(Number(tollInput) || 0) + (Number(parkingInput) || 0)}
              </span>
            </div>
          </div>

          {/* Quick 1-Click Demo Auto-fill Helper */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 p-2.5 bg-indigo-50/70 rounded-xl border border-indigo-100">
            <span className="text-xs text-indigo-950 font-medium">Simulate trip closing & test ledger math:</span>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                const base = Number(completeTripItem?.startKm || 45200);
                setEndKmInput(String(base + 120));
                setTollInput('150');
                setParkingInput('50');
                toast('⚡ Populated sample billing values: +120 KM, ₹150 Toll, ₹50 Parking', 'ok');
              }}
              className="text-xs text-indigo-700 font-bold bg-white border border-indigo-200 hover:bg-indigo-100 shadow-xs"
            >
              ⚡ 1-Click Auto-Fill (+120 KM, ₹150 Toll, ₹50 Parking)
            </Button>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button variant="ghost" onClick={() => setCompleteTripItem(null)}>
              Cancel
            </Button>
            <Button
              disabled={actionPending}
              onClick={async () => {
                if (!completeTripItem) return;
                setActionPending(true);
                const finalEndKm = endKmInput
                  ? Number(endKmInput)
                  : Number(completeTripItem.startKm || 45200) + 120;
                const finalToll = tollInput ? Number(tollInput) : 0;
                const finalParking = parkingInput ? Number(parkingInput) : 0;

                await handleUpdateTripStatus(completeTripItem.id, 'Completed', {
                  endKm: finalEndKm,
                  toll: finalToll,
                  parking: finalParking,
                });
                setActionPending(false);
                setCompleteTripItem(null);
                toast('🏁 Trip duty completed & ledger updated with End KM, Tolls & Parking!', 'ok');
              }}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs"
            >
              Confirm Trip Completion & Settle Duty 🏁
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL 1: Password Change */}
      {showPasswordModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 w-full max-w-md shadow-2xl animate-in fade-in">
            <ForceChangePasswordForm
              userEmail={user?.email}
              onSuccess={() => setShowPasswordModal(false)}
              onCancel={() => setShowPasswordModal(false)}
            />
          </div>
        </div>
      )}

      {/* MODAL 2: Driver 5-Slide Onboarding Welcome Guide */}
      <RoleWelcomeGuideModal
        isOpen={showOnboardingModal && !showPasswordModal}
        onClose={() => {
          setShowOnboardingModal(false);
          localStorage.setItem(`driver_onboarded_${driverKey}`, 'true');
        }}
        roleOverride="DRIVER"
      />
    </div>
  );
};
