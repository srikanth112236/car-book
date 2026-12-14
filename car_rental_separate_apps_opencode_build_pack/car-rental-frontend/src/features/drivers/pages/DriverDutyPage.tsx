import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { useAuthStore } from '@/app/store';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { DriverFocusDock } from '@/features/drivers/components/DriverFocusDock';
import { DriverRoutePlanner } from '@/features/drivers/components/DriverRoutePlanner';
import { DriverTripChatPanel } from '@/features/drivers/components/DriverTripChatPanel';
import { DoorstepPanel } from '@/features/bookings/components/DoorstepPanel';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { useToast } from '@/shared/components/feedback/Toast';
import { subscribeHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';
import { useRealtime } from '@/lib/socket';
import { driverBackendStatus, driverRideAction, driverUiStatus } from '@/features/drivers/driver-status';
import {
  isNetworkFailure,
  listDriverActions,
  queueDriverAction,
  subscribeDriverActionQueue,
} from '@/shared/lib/driver-trip-offline';
import { ForceChangePasswordForm } from '@/features/auth/components/ForceChangePasswordForm';
import { RoleWelcomeGuideModal } from '@/shared/components/ui/RoleWelcomeGuideModal';

import { Modal } from '@/shared/components/ui/Modal';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';

export const DriverDutyPage: React.FC = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuthStore();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  const isDriverUser = (user?.role || '').toUpperCase() === 'DRIVER' || user?.isDriver === true || Boolean((user as any)?.driverId);
  const driverKey = user?._id || 'guest_driver';

  const [isOnDuty, setIsOnDuty] = useState(true);
  const [safety, setSafety] = useState<any>(null);
  const [allowanceModal, setAllowanceModal] = useState<'food' | 'night' | 'overtime' | null>(null);
  const [allowanceAmount, setAllowanceAmount] = useState('300');
  const [allowanceNotes, setAllowanceNotes] = useState('');
  const [incidentModal, setIncidentModal] = useState(false);
  const [incidentType, setIncidentType] = useState('breakdown');
  const [incidentSeverity, setIncidentSeverity] = useState('high');
  const [incidentDescription, setIncidentDescription] = useState('');
  const [incidentLocation, setIncidentLocation] = useState('');
  const [releaseTripItem, setReleaseTripItem] = useState<any | null>(null);
  const [releaseAction, setReleaseAction] = useState<'Reject' | 'NoShow'>('Reject');
  const [releaseReason, setReleaseReason] = useState('');
  const [showPasswordModal, setShowPasswordModal] = useState<boolean>(false);
  const [showOnboardingModal, setShowOnboardingModal] = useState<boolean>(false);
  const [realtimeTick, setRealtimeTick] = useState<number>(0);
  const [queuedActionCount, setQueuedActionCount] = useState(0);
  const [failedActionCount, setFailedActionCount] = useState(0);

  useEffect(() => {
    if (!user?.companyId || !user?._id) {
      setQueuedActionCount(0);
      setFailedActionCount(0);
      return;
    }
    const syncCount = () => {
      const rows = listDriverActions(String(user.companyId), String(user._id));
      setQueuedActionCount(rows.filter((row) => row.status !== 'failed').length);
      setFailedActionCount(rows.filter((row) => row.status === 'failed').length);
    };
    syncCount();
    return subscribeDriverActionQueue(syncCount);
  }, [user?.companyId, user?._id]);

  // Modals for Ride Ops Handshake & Completion
  const [startTripItem, setStartTripItem] = useState<any | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [startKmInput, setStartKmInput] = useState('');
  const [revealPasscode, setRevealPasscode] = useState(false);
  const [completeTripItem, setCompleteTripItem] = useState<any | null>(null);
  const [endKmInput, setEndKmInput] = useState('');
  const [tollInput, setTollInput] = useState('');
  const [parkingInput, setParkingInput] = useState('');
  const [returnChecks, setReturnChecks] = useState<Record<string, any>>({});
  const [returnNotes, setReturnNotes] = useState('');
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

  const loadSafety = async () => {
    if (!isDriverUser) return;
    try {
      const data = await api<any>('/drivers/me/safety');
      setSafety(data);
      setIsOnDuty(Boolean(data?.duty?.onDuty));
    } catch {
      setSafety(null);
    }
  };

  useEffect(() => {
    void loadSafety();
  }, [isDriverUser, driverKey, realtimeTick]);

  // Sync duty status to backend driver record
  const handleToggleDuty = async () => {
    const nextDuty = !isOnDuty;
    setIsOnDuty(nextDuty);
    try {
      await api('/drivers/me/status', {
        method: 'PATCH',
        body: { status: nextDuty ? 'Available' : 'Off Duty' },
      });
      queryClient.invalidateQueries({ queryKey: ['drivers'] });
      queryClient.invalidateQueries({ queryKey: ['dispatch'] });
      await loadSafety();
      toast(nextDuty ? '🟢 You are now ON DUTY and available for trips' : '⚪ You are now OFF DUTY', 'ok');
    } catch (err: any) {
      setIsOnDuty(!nextDuty);
      toast(err?.message || 'Could not update duty status', 'danger');
    }
  };

  const claimAllowance = (type: 'food' | 'night' | 'overtime') => {
    setAllowanceModal(type);
    setAllowanceAmount(type === 'food' ? '300' : type === 'night' ? '500' : '');
    setAllowanceNotes('');
  };

  const submitAllowance = async () => {
    if (!allowanceModal) return;
    const amount = Number(allowanceAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast('Enter a valid allowance amount', 'danger');
      return;
    }
    try {
      await api('/drivers/me/allowances', {
        method: 'POST',
        body: { type: allowanceModal, amount, notes: allowanceNotes.trim() || undefined },
      });
      toast('Allowance claim submitted for approval', 'ok');
      setAllowanceModal(null);
      await loadSafety();
    } catch (err: any) {
      toast(err?.message || 'Could not submit allowance claim', 'danger');
    }
  };

  const reportIncident = () => {
    setIncidentDescription('');
    setIncidentLocation('');
    setIncidentType('breakdown');
    setIncidentSeverity('high');
    setIncidentModal(true);
  };

  const submitIncident = async () => {
    if (incidentDescription.trim().length < 5) {
      toast('Describe the incident in at least 5 characters', 'danger');
      return;
    }
    try {
      const result = await api<any>('/drivers/me/incidents', {
        method: 'POST',
        body: {
          description: incidentDescription.trim(),
          severity: incidentSeverity,
          location: incidentLocation.trim() || undefined,
          type: incidentType,
        },
      });
      toast(`Incident ${result.incident?.ticketNumber || ''} reported`, 'ok');
      setIncidentModal(false);
      await loadSafety();
    } catch (err: any) {
      toast(err?.message || 'Could not report incident', 'danger');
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

  const openReleaseTrip = (trip: any, action: 'Reject' | 'NoShow') => {
    if (!isDriverUser) {
      toast('Admin preview is read-only.', 'info');
      return;
    }
    setReleaseTripItem(trip);
    setReleaseAction(action);
    setReleaseReason('');
  };

  const submitReleaseTrip = async () => {
    if (!releaseTripItem) return;
    const reason = releaseReason.trim();
    if (reason.length < 5) {
      toast('Write a short reason before releasing this trip.', 'danger');
      return;
    }
    try {
      const ride = await api<any>(`/rides/by-booking/${releaseTripItem.id}`);
      if (!ride?._id) throw new Error('No active ride record found. Contact dispatch.');
      await api(`/rides/${ride._id}/action`, {
        method: 'POST',
        body: { action: releaseAction, reason },
      });
      toast(
        releaseAction === 'NoShow'
          ? 'Customer no-show recorded. Dispatch has been notified.'
          : 'Trip released back to dispatch.',
        'ok',
      );
      setReleaseTripItem(null);
      setReleaseReason('');
      refreshDriverQueue();
    } catch (err: any) {
      toast(err?.message || 'Could not release this trip', 'danger');
    }
  };

  const refreshDriverQueue = () => {
    setRealtimeTick((t) => t + 1);
    void queryClient.invalidateQueries({ queryKey: ['driver'] });
    void queryClient.invalidateQueries({ queryKey: ['bookings'] });
    void queryClient.invalidateQueries({ queryKey: ['dispatch'] });
  };
  useRealtime('notification', refreshDriverQueue);
  useRealtime('driver.assigned', refreshDriverQueue);
  useRealtime('driver.accepted', refreshDriverQueue);
  useRealtime('driver.arrived', refreshDriverQueue);
  useRealtime('ride.started', refreshDriverQueue);
  useRealtime('ride.completed', refreshDriverQueue);
  useRealtime('booking.status_changed', refreshDriverQueue);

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

  const { data: company } = useQuery({
    queryKey: ['public', 'company'],
    queryFn: () =>
      api<{ name?: string; phone?: string; email?: string }>('/public/company').catch(() => null),
    staleTime: 5 * 60_000,
  });

  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['driver', 'duty', 'bookings', realtimeTick],
    queryFn: () =>
      api<any>('/bookings?scope=active&sort=scheduledAt&limit=100').catch(() => null),
    retry: false,
    refetchInterval: 30_000,
  });

  const realBookings = useMemo(() => {
    const fetchedList = Array.isArray(bookingsData)
      ? bookingsData
      : bookingsData?.data || bookingsData?.items || bookingsData?.bookings || [];

    const fallbackBookings: any[] = [];

    // Deduplicate by _id or bookingNumber; server data only.
    const combined = [...fetchedList, ...fallbackBookings];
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
      const currentStatus =
        statusOverrides[b._id || b.bookingNumber || idx] || driverUiStatus(b.status) || 'Assigned';

      let billingLog: any = null;
      try {
        const rawBilling =
          localStorage.getItem(`wh-billing-log-${b._id}`) ||
          localStorage.getItem(`wh-billing-log-${b.bookingNumber}`);
        if (rawBilling) billingLog = JSON.parse(rawBilling);
      } catch {
        /* ignore */
      }

      const startKmRaw =
        b.digitalContract?.preTripChecklist?.odometerKm ??
          b.startKm ??
          billingLog?.startKm ??
          null;
      const startKm = startKmRaw != null && Number.isFinite(Number(startKmRaw)) ? Number(startKmRaw) : null;

      const isPreTripInspected = Boolean(
        b.digitalContract?.preTripChecklist ||
          localStorage.getItem(`wh-inspection-${b._id}-pretrip`) ||
          localStorage.getItem(`wh-inspection-latest-${b._id}`),
      );

      return {
        id: b._id || `drv-t-${idx}`,
        bookingNumber: b.bookingNumber || b._id || '—',
        customerName: b.customerName || b.customer?.name || 'Customer',
        customerPhone: b.customerPhone || b.customer?.phone || '',
        pickupAddress: b.pickupLocation || b.trip?.pickup || '—',
        dropoffAddress: b.dropoffLocation || b.trip?.drop || '—',
        pickupTime: b.scheduledAt ? new Date(b.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Flexible',
        scheduledAtIso: b.scheduledAt || null,
        vehicleModel: b.vehicleName || b.vehicle ? `${b.vehicle?.make || ''} ${b.vehicle?.model || ''}`.trim() : 'Assigned Fleet Vehicle',
        plateNumber: b.plateNumber || b.vehicle?.registrationNumber || '—',
        status: currentStatus,
        startKm,
        billingLog,
        isPreTripInspected,
        rawBooking: b,
      };
    });
  }, [realBookings, statusOverrides, activeCity]);

  const handleUpdateTripStatus = async (tripId: string, nextStatus: string, payload: Record<string, any> = {}): Promise<boolean> => {
    if (!isDriverUser) {
      toast('Admin preview is read-only. Use the dispatch board or impersonate a driver to act.', 'info');
      return false;
    }

    try {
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

    // Map duty portal status to backend Booking state machine.
    const backendStatus = driverBackendStatus(nextStatus);
    const rideAction = driverRideAction(nextStatus);

    try {
      if (tripId && !tripId.startsWith('drv-t-')) {
        // Advance the active ride when one exists. The backend ride action now
        // owns the booking transition too, so we must not send a second write.
        let rideHandled = false;
        const ride = await api<any>(`/rides/by-booking/${tripId}`).catch(() => null);
        if (ride?._id) {
          await api<any>(`/rides/${ride._id}/action`, {
            method: 'POST',
            body: { action: rideAction, ...payload },
          });
          rideHandled = true;
        }

        if (!rideHandled) {
          await api(`/bookings/${tripId}/transition`, {
            method: 'POST',
            body: { to: backendStatus },
          });
        }
      }
      setStatusOverrides((prev) => ({ ...prev, [tripId]: nextStatus }));
      queryClient.invalidateQueries({ queryKey: ['driver'] });
      queryClient.invalidateQueries({ queryKey: ['dispatch'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      await loadSafety();
      toast(`Trip status updated to ${nextStatus} and synchronized live!`, 'ok');
      return true;
    } catch (err: any) {
      if (isNetworkFailure(err) && user?.companyId && user?._id && tripId && !tripId.startsWith('drv-t-')) {
        queueDriverAction(String(user.companyId), String(user._id), {
          kind: 'trip-status',
          tripId,
          nextStatus: backendStatus,
          rideAction,
          payload,
        });
        setStatusOverrides((prev) => ({ ...prev, [tripId]: nextStatus }));
        toast('Saved offline. This trip action will retry automatically when the connection returns.', 'info');
        return true;
      }
      toast(err?.message || `Could not update trip #${tripId} to ${nextStatus}`, 'danger');
      return false;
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
      {queuedActionCount > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <strong>{queuedActionCount} trip action{queuedActionCount === 1 ? '' : 's'} saved offline.</strong>{' '}
          They will retry automatically when the connection returns. Keep this device online and do not sign out.
        </div>
      )}
      {failedActionCount > 0 && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-950">
          <strong>{failedActionCount} saved action{failedActionCount === 1 ? '' : 's'} could not sync.</strong>{' '}
          The trip changed while offline, so automatic retry was stopped. Contact dispatch before continuing.
        </div>
      )}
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

      {isDriverUser && activeTrips[0]?.rawBooking?.delivery?.mode === 'doorstep' && (
        <DoorstepPanel booking={activeTrips[0].rawBooking} />
      )}

      {isDriverUser && (
        <DriverFocusDock
          trip={
            activeTrips[0]
              ? {
                  id: activeTrips[0].id,
                  bookingNumber: activeTrips[0].bookingNumber,
                  status: activeTrips[0].status,
                  scheduledAt: activeTrips[0].scheduledAtIso || activeTrips[0].pickupTime,
                  customerName: activeTrips[0].customerName,
                  customerPhone: activeTrips[0].customerPhone,
                  pickupAddress: activeTrips[0].pickupAddress,
                  dropoffAddress: activeTrips[0].dropoffAddress,
                }
              : null
          }
        />
      )}

      {isDriverUser && (
        <DriverRoutePlanner
          trips={activeTrips.map((trip) => ({
            id: trip.id,
            bookingNumber: trip.bookingNumber,
            status: trip.status,
            scheduledAt: trip.scheduledAtIso || trip.pickupTime,
            pickupAddress: trip.pickupAddress,
            dropoffAddress: trip.dropoffAddress,
          }))}
        />
      )}

      {isDriverUser && activeTrips[0]?.id && (
        <DriverTripChatPanel bookingId={activeTrips[0].id} />
      )}

      {/* Page Header */}
      <PageHeader
        title={isDriverUser ? 'Duty Console' : 'Fleet Duty Monitor'}
        description={isDriverUser ? `${user?.name || 'Driver'} · ${activeBranchName}` : `Fleet operations · ${activeBranchName}`}
        actions={
          isDriverUser ? (
            <>
              <Button
                onClick={handleToggleDuty}
                className={isOnDuty ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-white'}
              >
                {isOnDuty ? 'On Duty' : 'Off Duty'}
              </Button>
              <Button variant="secondary" onClick={() => setShowOnboardingModal(true)}>
                Feature tour
              </Button>
              <Button variant="secondary" onClick={() => setShowPasswordModal(true)}>
                Change password
              </Button>
            </>
          ) : (
            <Link to="/admin/drivers" className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700">
              Drivers management →
            </Link>
          )
        }
      />

      {/* Driver Stats */}
      {safety && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <Card className="p-5 bg-white border border-slate-200 shadow-xs">
            <span className="text-xs text-slate-500 font-bold uppercase tracking-wider block">Assigned Trips</span>
            <span className="text-2xl font-black text-slate-900 mt-1 block">{activeTrips.length} Trips</span>
            <span className="text-xs text-slate-500 mt-1 block">Active dispatch orders</span>
          </Card>
          <Card className={`p-5 border shadow-xs ${safety.duty.fatigue === 'critical' ? 'bg-rose-50 border-rose-200' : safety.duty.fatigue === 'warning' ? 'bg-amber-50 border-amber-200' : 'bg-white border-slate-200'}`}>
            <span className="text-xs text-slate-500 font-bold uppercase tracking-wider block">Duty remaining</span>
            <span className="text-2xl font-black text-slate-900 mt-1 block">{Math.floor((safety.duty.remainingMinutes || 0) / 60)}h {safety.duty.remainingMinutes % 60}m</span>
            <span className={`text-xs mt-1 block font-semibold ${safety.duty.fatigue === 'critical' ? 'text-rose-700' : safety.duty.fatigue === 'warning' ? 'text-amber-700' : 'text-slate-500'}`}>
              {safety.duty.elapsedMinutes ? `${Math.round((safety.duty.elapsedMinutes / 60) * 10) / 10}h elapsed` : 'Off duty'} · {safety.duty.fatigue}
            </span>
          </Card>
          <Card className="p-5 bg-white border border-slate-200 shadow-xs">
            <span className="text-xs text-slate-500 font-bold uppercase tracking-wider block">Documents</span>
            <span className={`text-2xl font-black mt-1 block ${safety.alerts?.some((a: any) => a.code === 'document_expired') ? 'text-rose-700' : safety.alerts?.some((a: any) => a.code === 'document_expiring') ? 'text-amber-700' : 'text-emerald-700'}`}>
              {safety.documents?.filter((d: any) => d.status === 'valid').length || 0}/{safety.documents?.length || 0}
            </span>
            <span className="text-xs text-slate-500 mt-1 block">Valid documents</span>
          </Card>
          <Card className="p-5 bg-white border border-slate-200 shadow-xs">
            <span className="text-xs text-slate-500 font-bold uppercase tracking-wider block">Allowance this month</span>
            <span className="text-2xl font-black text-emerald-600 mt-1 block">₹{Number(safety.allowance?.month || 0).toLocaleString('en-IN')}</span>
            <span className="text-xs text-slate-500 mt-1 block">Today ₹{Number(safety.allowance?.today || 0).toLocaleString('en-IN')}</span>
          </Card>
        </div>
      )}

      {safety?.alerts?.length > 0 && (
        <Card className="p-4 border-amber-200 bg-amber-50">
          <div className="text-xs font-bold uppercase text-amber-900">Safety alerts</div>
          <ul className="mt-2 space-y-1 text-xs text-amber-900">
            {safety.alerts.map((alert: any, index: number) => (
              <li key={`${alert.code}-${index}`}>{alert.severity === 'critical' ? '⛔' : '⚠️'} {alert.message}</li>
            ))}
          </ul>
        </Card>
      )}

      {safety?.recentIncidents?.length > 0 && (
        <Card className="p-4 border-rose-200 bg-rose-50/60">
          <div className="text-xs font-bold uppercase text-rose-900">Recent incidents on this vehicle</div>
          <ul className="mt-2 space-y-1 text-xs text-rose-900">
            {safety.recentIncidents.map((incident: any) => (
              <li key={incident._id} className="flex flex-wrap justify-between gap-2">
                <span>
                  {incident.ticketNumber} · {incident.type} · {incident.status}
                </span>
                <span className="font-semibold capitalize">{incident.severity}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Allowance claims + safety actions */}
      <Card className="p-5 space-y-3 bg-white border border-slate-200 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-extrabold uppercase rounded-full">
              Allowance claims & safety
            </span>
            <h3 className="text-base font-extrabold text-slate-900 mt-1">Batta, night halt and safety actions</h3>
            <p className="text-xs text-slate-500">Claims are recorded for approval; no amount is paid automatically.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => void claimAllowance('food')}>Claim food batta</Button>
            <Button size="sm" variant="secondary" onClick={() => void claimAllowance('night')}>Claim night halt</Button>
            <Button size="sm" variant="secondary" onClick={() => void claimAllowance('overtime')}>Claim overtime</Button>
            <Button size="sm" className="bg-rose-600 hover:bg-rose-700 text-white" onClick={() => void reportIncident()}>Report incident</Button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Today&apos;s claims</span>
            <span className="text-lg font-black text-emerald-700 block">₹{Number(safety?.allowance?.today || 0).toLocaleString('en-IN')}</span>
            <span className="text-[10px] text-slate-500">From submitted claims</span>
          </div>
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">This month</span>
            <span className="text-lg font-black text-sky-700 block">₹{Number(safety?.allowance?.month || 0).toLocaleString('en-IN')}</span>
            <span className="text-[10px] text-slate-500">Pending + approved claims</span>
          </div>
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Active handover</span>
            <span className="text-lg font-black text-amber-700 block">{safety?.activeBooking?.pickupHandoverStatus || 'No active trip'}</span>
            <span className="text-[10px] text-slate-500">Pickup checklist state</span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-500">Recent allowance claims</div>
            {safety?.allowance?.recent?.length ? (
              <ul className="mt-2 space-y-1.5">
                {safety.allowance.recent.slice(0, 5).map((claim: any) => (
                  <li key={claim._id} className="flex items-center justify-between gap-2">
                    <span className="capitalize text-slate-700">{claim.type} · {new Date(claim.date).toLocaleDateString('en-IN')}</span>
                    <span className="flex items-center gap-2">
                      <span className="font-mono font-bold">₹{Number(claim.amount || 0).toLocaleString('en-IN')}</span>
                      <Badge tone={claim.status === 'approved' || claim.status === 'paid' ? 'ok' : claim.status === 'rejected' ? 'danger' : 'warning'}>{claim.status}</Badge>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-slate-500">No claims this month.</p>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-500">Document expiry</div>
            {safety?.documents?.length ? (
              <ul className="mt-2 space-y-1.5">
                {safety.documents.map((doc: any) => (
                  <li key={doc.key} className="flex items-center justify-between gap-2">
                    <span className="text-slate-700">{doc.label}</span>
                    <span className={doc.status === 'expired' ? 'text-rose-700 font-bold' : doc.status === 'expiring' ? 'text-amber-700 font-bold' : doc.status === 'missing' ? 'text-slate-500' : 'text-emerald-700'}>
                      {doc.daysLeft == null ? doc.status : doc.daysLeft < 0 ? `expired ${Math.abs(doc.daysLeft)}d ago` : `${doc.daysLeft}d left`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-slate-500">No document expiry data on file.</p>
            )}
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
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                    {/* 1. Assigned */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 ${
                      trip.status !== 'Assigned' ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-amber-50 border-amber-300 text-amber-900'
                    }`}>
                      <span className="text-[10px] uppercase">{trip.status !== 'Assigned' ? '✓ 1. Accepted' : '⚡ 1. Assign'}</span>
                      <span className="text-[11px] font-extrabold">{trip.status === 'Assigned' ? 'Accept Order' : 'Confirmed'}</span>
                    </div>

                    {/* 2. Arrived */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 ${
                      ['Arrived', 'In Progress', 'Ride In Progress', 'Completed'].includes(trip.status)
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : trip.status === 'Accepted'
                        ? 'bg-sky-50 border-sky-300 text-sky-900'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}>
                      <span className="text-[10px] uppercase">2. Arrival</span>
                      <span className="text-[11px] font-extrabold">
                        {['Arrived', 'In Progress', 'Ride In Progress', 'Completed'].includes(trip.status) ? '✓ Arrived' : 'En Route'}
                      </span>
                    </div>

                    {/* 3. Ride In Progress */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 ${
                      ['In Progress', 'Ride In Progress', 'Completed'].includes(trip.status)
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : trip.status === 'Arrived'
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}>
                      <span className="text-[10px] uppercase">3. Passcode</span>
                      <span className="text-[11px] font-extrabold">
                        {['In Progress', 'Ride In Progress', 'Completed'].includes(trip.status) ? '✓ In Progress' : 'OTP Verify'}
                      </span>
                    </div>

                    {/* 4. Completed */}
                    <div className={`p-2 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 ${
                      trip.status === 'Completed'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}>
                      <span className="text-[10px] uppercase">4. Billing</span>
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
                        <span>Start Odometer: <strong>{trip.startKm != null ? `${trip.startKm} KM` : 'not recorded'}</strong></span>
                        <span>•</span>
                        <span>End Odometer: <strong>{trip.billingLog?.endKm != null ? `${trip.billingLog.endKm} KM` : 'not recorded'}</strong></span>
                        {trip.startKm != null && trip.billingLog?.endKm != null && (
                          <>
                            <span>•</span>
                            <span className="bg-emerald-200/80 text-emerald-950 px-2 py-0.5 rounded font-bold">
                              +{Math.max(0, Number(trip.billingLog.endKm) - Number(trip.startKm))} KM Run
                            </span>
                          </>
                        )}
                        <span>•</span>
                        <span>Tolls: <strong>₹{trip.billingLog?.toll ?? 0}</strong></span>
                        <span>•</span>
                        <span>Parking: <strong>₹{trip.billingLog?.parking ?? 0}</strong></span>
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
                          setStartKmInput(trip.startKm != null ? String(trip.startKm) : '');
                          setRevealPasscode(false);
                        }}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
                      >
                        🚀 Start Passenger Ride (Enter OTP)
                      </Button>
                    )}

                    {(trip.status === 'Accepted' || trip.status === 'Arrived') && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openReleaseTrip(trip, 'Reject')}
                        >
                          Release trip
                        </Button>
                        {trip.status === 'Arrived' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => openReleaseTrip(trip, 'NoShow')}
                          >
                            Customer no-show
                          </Button>
                        )}
                      </>
                    )}

                    {/* Completion & Billing Log Button (Interactive on All active states) */}
                    <Button
                      onClick={() => {
                        setCompleteTripItem(trip);
                        setEndKmInput(
                          trip.billingLog?.endKm != null ? String(trip.billingLog.endKm) : '',
                        );
                        setTollInput(
                          trip.billingLog?.toll != null ? String(trip.billingLog.toll) : '',
                        );
                        setParkingInput(
                          trip.billingLog?.parking != null ? String(trip.billingLog.parking) : '',
                        );
                        setReturnChecks({});
                        setReturnNotes('');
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
            {startTripItem?.rawBooking?.qrPickupToken && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/80 pt-2">
                <span className="text-[10px] font-semibold text-amber-800">Customer passcode on record</span>
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-amber-200/80 px-2.5 py-0.5 font-mono text-xs font-black text-amber-950">
                    {revealPasscode ? startTripItem.rawBooking.qrPickupToken : '••••'}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setRevealPasscode((value) => !value)}
                  >
                    {revealPasscode ? 'Hide' : 'Reveal'}
                  </Button>
                </div>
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
                placeholder="Enter the current odometer reading"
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
                const started = await handleUpdateTripStatus(startTripItem.id, 'In Progress', {
                  otp: otpInput || undefined,
                  startKm: startKmInput ? Number(startKmInput) : undefined,
                });
                setActionPending(false);
                if (started) setStartTripItem(null);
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
              <span>Starting Odometer: <strong className="font-mono text-slate-900">{completeTripItem?.startKm != null ? `${completeTripItem.startKm} KM` : 'not recorded'}</strong></span>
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
                placeholder="Enter the closing odometer reading"
                className="font-mono text-base font-bold text-slate-900"
              />
              <span className="text-[10px] text-slate-500 mt-1 block font-mono">
                Start: {completeTripItem?.startKm != null ? `${completeTripItem.startKm} KM` : 'not recorded'}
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

          {safety?.returnChecklist?.length > 0 && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
              <div className="text-xs font-extrabold text-indigo-950">Return handover checklist</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {safety.returnChecklist.map((item: any) => (
                  <div key={item.key}>
                    {item.key === 'odometerKm' ? (
                      <div className="text-xs text-indigo-900">
                        <span className="font-semibold">{item.label}</span>
                        <span className="ml-2 font-mono">{endKmInput || 'uses ending odometer above'}</span>
                      </div>
                    ) : item.type === 'number' ? (
                      <>
                        <label htmlFor={`return-${item.key}`} className="font-bold text-indigo-950 block mb-1 text-xs">{item.label} *</label>
                        <Input
                          id={`return-${item.key}`}
                          type="number"
                          value={returnChecks[item.key] ?? ''}
                          onChange={(e) => setReturnChecks((prev) => ({ ...prev, [item.key]: e.target.value }))}
                        />
                      </>
                    ) : (
                      <label className="flex items-center gap-2 text-xs font-semibold text-indigo-950">
                        <input
                          type="checkbox"
                          checked={Boolean(returnChecks[item.key])}
                          onChange={(e) => setReturnChecks((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                        />
                        {item.label} *
                      </label>
                    )}
                  </div>
                ))}
              </div>
              <div>
                <label htmlFor="return-notes" className="font-bold text-indigo-950 block mb-1 text-xs">Return notes / damage observed</label>
                <Input
                  id="return-notes"
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  placeholder="Optional notes for the return handover"
                />
              </div>
            </div>
          )}

          {/* Realtime Live Trip Distance & Extra Charges Calculation */}
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 grid grid-cols-2 gap-3 text-center">
            <div>
              <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Trip Distance</span>
              <span className="text-base font-black text-indigo-700 font-mono">
                {completeTripItem?.startKm != null ? `${Math.max(0, (Number(endKmInput) || 0) - Number(completeTripItem.startKm))} KM` : 'Record start KM first'}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Extra Out-of-Pocket</span>
              <span className="text-base font-black text-emerald-700 font-mono">
                ₹{(Number(tollInput) || 0) + (Number(parkingInput) || 0)}
              </span>
            </div>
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
                const finalEndKm = Number(endKmInput);
                if (!Number.isFinite(finalEndKm) || finalEndKm <= 0) {
                  toast('Enter the actual ending odometer reading', 'danger');
                  setActionPending(false);
                  return;
                }
                if (completeTripItem.startKm != null && finalEndKm <= Number(completeTripItem.startKm)) {
                  toast('Ending odometer must be greater than the starting odometer', 'danger');
                  setActionPending(false);
                  return;
                }
                const finalToll = tollInput ? Number(tollInput) : 0;
                const finalParking = parkingInput ? Number(parkingInput) : 0;

                const checklistItems: Record<string, any> = {};
                for (const item of safety?.returnChecklist || []) {
                  if (item.key === 'odometerKm') {
                    checklistItems[item.key] = finalEndKm;
                  } else if (item.type === 'number') {
                    const value = Number(returnChecks[item.key]);
                    if (!Number.isFinite(value)) {
                      toast(`${item.label} is required`, 'danger');
                      setActionPending(false);
                      return;
                    }
                    checklistItems[item.key] = value;
                  } else {
                    if (!returnChecks[item.key]) {
                      toast(`${item.label} must be confirmed`, 'danger');
                      setActionPending(false);
                      return;
                    }
                    checklistItems[item.key] = true;
                  }
                }

                try {
                  await api('/drivers/me/return-inspection', {
                    method: 'POST',
                    body: {
                      bookingId: completeTripItem.id,
                      odometer: finalEndKm,
                      checklist: { items: checklistItems },
                      notes: returnNotes || undefined,
                    },
                  });
                } catch (err: any) {
                  if (isNetworkFailure(err) && user?.companyId && user?._id) {
                    queueDriverAction(String(user.companyId), String(user._id), {
                      kind: 'return-inspection',
                      tripId: completeTripItem.id,
                      bookingNumber: completeTripItem.bookingNumber,
                      payload: {
                        bookingId: completeTripItem.id,
                        odometer: finalEndKm,
                        checklist: { items: checklistItems },
                        notes: returnNotes || undefined,
                      },
                    });
                    queueDriverAction(String(user.companyId), String(user._id), {
                      kind: 'trip-status',
                      tripId: completeTripItem.id,
                      bookingNumber: completeTripItem.bookingNumber,
                      nextStatus: 'Completed',
                      rideAction: 'Complete',
                      payload: { endKm: finalEndKm, toll: finalToll, parking: finalParking },
                    });
                    setStatusOverrides((prev) => ({ ...prev, [completeTripItem.id]: 'Completed' }));
                    setCompleteTripItem(null);
                    setActionPending(false);
                    toast('Completion saved offline. Return inspection and billing will retry when online.', 'info');
                    return;
                  }
                  toast(err?.message || 'Return handover could not be recorded', 'danger');
                  setActionPending(false);
                  return;
                }

                const completed = await handleUpdateTripStatus(completeTripItem.id, 'Completed', {
                  endKm: finalEndKm,
                  toll: finalToll,
                  parking: finalParking,
                });
                setActionPending(false);
                if (!completed) return;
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

      <Modal
        open={allowanceModal !== null}
        onClose={() => setAllowanceModal(null)}
        title={`Claim ${allowanceModal || ''} allowance`}
      >
        <div className="space-y-3 text-xs">
          <label className="block font-bold text-slate-700">
            Amount (₹)
            <Input
              type="number"
              min={1}
              max={10000}
              value={allowanceAmount}
              onChange={(e) => setAllowanceAmount(e.target.value)}
              className="mt-1"
            />
          </label>
          <label className="block font-bold text-slate-700">
            Notes (optional)
            <Textarea
              value={allowanceNotes}
              onChange={(e) => setAllowanceNotes(e.target.value)}
              rows={3}
              className="mt-1"
              placeholder="Night halt, food, overtime reason…"
            />
          </label>
          <p className="text-[11px] text-slate-500">
            Claims are submitted for approval. The amount is not paid automatically.
          </p>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <Button variant="secondary" onClick={() => setAllowanceModal(null)}>Cancel</Button>
            <Button onClick={() => void submitAllowance()}>Submit claim</Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={releaseTripItem !== null}
        onClose={() => setReleaseTripItem(null)}
        title={releaseAction === 'NoShow' ? 'Record customer no-show' : 'Release accepted trip'}
      >
        <div className="space-y-3 text-xs">
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            {releaseAction === 'NoShow'
              ? 'This closes the trip as a customer no-show. Dispatch will review the evidence.'
              : 'This returns the trip to dispatch and releases you from the assignment.'}
          </p>
          <label className="block font-bold text-slate-700">
            Reason
            <Textarea
              value={releaseReason}
              onChange={(e) => setReleaseReason(e.target.value)}
              rows={3}
              className="mt-1"
              placeholder="Customer not reachable, waited 15 minutes at pickup, vehicle issue…"
            />
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <Button variant="secondary" onClick={() => setReleaseTripItem(null)}>Cancel</Button>
            <Button
              className={releaseAction === 'NoShow' ? 'bg-rose-600 text-white' : undefined}
              onClick={() => void submitReleaseTrip()}
            >
              {releaseAction === 'NoShow' ? 'Record no-show' : 'Release trip'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={incidentModal} onClose={() => setIncidentModal(false)} title="Report safety incident">
        <div className="space-y-3 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block font-bold text-slate-700">
              Type
              <Select
                value={incidentType}
                onChange={setIncidentType}
                options={[
                  { value: 'breakdown', label: 'Breakdown' },
                  { value: 'accident', label: 'Accident' },
                  { value: 'tyre', label: 'Tyre' },
                  { value: 'electrical', label: 'Electrical' },
                  { value: 'other', label: 'Other' },
                ]}
                className="mt-1"
              />
            </label>
            <label className="block font-bold text-slate-700">
              Severity
              <Select
                value={incidentSeverity}
                onChange={setIncidentSeverity}
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                  { value: 'critical', label: 'Critical' },
                ]}
                className="mt-1"
              />
            </label>
          </div>
          <label className="block font-bold text-slate-700">
            Description
            <Textarea
              value={incidentDescription}
              onChange={(e) => setIncidentDescription(e.target.value)}
              rows={4}
              className="mt-1"
              placeholder="What happened, who is involved and what help is needed?"
            />
          </label>
          <label className="block font-bold text-slate-700">
            Location (optional)
            <Input
              value={incidentLocation}
              onChange={(e) => setIncidentLocation(e.target.value)}
              className="mt-1"
              placeholder="Landmark or coordinates"
            />
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <Button variant="secondary" onClick={() => setIncidentModal(false)}>Cancel</Button>
            <Button className="bg-rose-600 text-white hover:bg-rose-700" onClick={() => void submitIncident()}>
              Report incident
            </Button>
          </div>
        </div>
      </Modal>

      <Card className="p-4">
        <CardTitle>Driver support</CardTitle>
        <p className="mt-1 text-xs text-slate-500">
          Call control for live trip issues, or report a safety incident above. For emergencies use SOS.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {company?.phone && (
            <a href={`tel:${company.phone}`}>
              <Button size="sm" variant="secondary">Call control</Button>
            </a>
          )}
          {company?.email && (
            <a href={`mailto:${company.email}?subject=Driver support`}>
              <Button size="sm" variant="secondary">Email support</Button>
            </a>
          )}
          {!company?.phone && !company?.email && (
            <span className="text-xs text-slate-500">Control-room contact is not configured.</span>
          )}
        </div>
      </Card>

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
