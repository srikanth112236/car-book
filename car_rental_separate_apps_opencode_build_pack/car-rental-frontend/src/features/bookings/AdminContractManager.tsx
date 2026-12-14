import React, { useRef, useState, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import { useToast } from '@/shared/components/feedback/Toast';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { DigitalRentalAgreementDocument } from '@/features/bookings/components/DigitalRentalAgreementDocument';
import { getSavedMasterSignature, getContractSignature } from '@/shared/components/ui/ESignatureSettingsCard';
import { emitHandoverRealtimeEvent, subscribeHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';
import { saveHandoverMedia, getHandoverMedia, compressImageFile } from '@/shared/lib/handover-db';
import { validateHandshakeCode } from '@/shared/lib/qr-tokens';
import { useCompanySettings } from '@/features/settings/hooks/useSettings';

export const AdminContractManager: React.FC = () => {
  const toast = useToast();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data: companySettings } = useCompanySettings();

  // View state: 'table' (Roster View) or 'details' (Selected Booking Inspection Workspace)
  const [viewMode, setViewMode] = useState<'table' | 'details'>('table');
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);

  // Inspection workspace sub-tabs
  const [activeStage, setActiveStage] = useState<'pretrip' | 'posttrip' | 'contract'>('pretrip');
  const [filterStatus, setFilterStatus] = useState<'all' | 'assigned' | 'in_progress' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Fetch real booking data
  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['admin', 'bookings', 'contracts'],
    queryFn: () => api<any>('/bookings?limit=50').catch(() => null),
    retry: false,
  });

  // Phase 3: no mock/fallback PII — server data only, else empty state.
  const fallbackBookings = useMemo(() => [] as any[], []);

  const [statusOverrides, setStatusOverrides] = useState<Record<string, string>>({});

  const realBookings = useMemo(() => {
    const list = Array.isArray(bookingsData)
      ? bookingsData
      : bookingsData?.data || bookingsData?.items || bookingsData?.bookings || [];

    const combined = [...list, ...fallbackBookings];
    const uniqueMap = new Map();
    combined.forEach((item) => {
      const key = item._id || item.bookingNumber;
      if (key && !uniqueMap.has(key)) uniqueMap.set(key, item);
    });
    const baseList = Array.from(uniqueMap.values());

    return baseList.map((b: any) => ({
      ...b,
      status: statusOverrides[b._id] || statusOverrides[b.bookingNumber] || b.status || 'Assigned',
    }));
  }, [bookingsData, fallbackBookings, statusOverrides]);

  // Branch filter with direct driver match bypass
  const branchBookings = useMemo(() => {
    return realBookings.filter((b: any) => {
      const isDirectMatch =
        b.driverEmail === user?.email ||
        (b.driverId && user?._id && b.driverId === user?._id);

      if (isDirectMatch) return true;
      if (activeBranchId === 'all') return true;

      const bCity = b.city || b.pickupCity || b.pickupLocation || '';
      return bCity.toLowerCase().includes(activeCity.toLowerCase()) || activeCity.toLowerCase().includes(bCity.toLowerCase());
    });
  }, [realBookings, activeBranchId, activeCity, user]);

  // Search & Status filtering
  const filteredBookings = useMemo(() => {
    return branchBookings.filter((b: any) => {
      // Status filter
      if (filterStatus === 'assigned' && (b.status !== 'Assigned' && b.status !== 'Accepted')) return false;
      if (filterStatus === 'in_progress' && (b.status !== 'In Progress' && b.status !== 'Arrived')) return false;
      if (filterStatus === 'completed' && b.status !== 'Completed') return false;

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const bNum = (b.bookingNumber || '').toLowerCase();
        const cName = (b.customerName || b.customer?.name || '').toLowerCase();
        const cPhone = (b.customerPhone || b.customer?.phone || '').toLowerCase();
        const vName = (b.vehicleName || b.vehicle?.name || '').toLowerCase();
        const pNum = (b.plateNumber || '').toLowerCase();

        return bNum.includes(q) || cName.includes(q) || cPhone.includes(q) || vName.includes(q) || pNum.includes(q);
      }
      return true;
    });
  }, [branchBookings, filterStatus, searchQuery]);

  // Active selected booking for details workspace view
  const selectedBooking = useMemo(() => {
    if (!selectedBookingId) return filteredBookings[0] || branchBookings[0] || null;
    return (
      branchBookings.find((b) => b._id === selectedBookingId || b.bookingNumber === selectedBookingId) ||
      filteredBookings[0] ||
      null
    );
  }, [selectedBookingId, branchBookings, filteredBookings, fallbackBookings]);

  const contractInfo = useMemo(() => {
    // Phase 3: empty state when no server booking is selected (no mock PII).
    if (!selectedBooking) {
      return {
        id: '', bookingNumber: '', customerName: '', phone: '',
        vehicleModel: '', plateNumber: '', pickupLocation: '', dropoffLocation: '',
        scheduledAt: '', fare: 0, status: '',
      };
    }
    return {
      id: selectedBooking._id,
      bookingNumber: selectedBooking.bookingNumber || `BK-${selectedBooking._id?.slice(-6)}`,
      customerName: selectedBooking.customerName || selectedBooking.customer?.name || 'Valued Customer',
      phone: selectedBooking.customerPhone || selectedBooking.customer?.phone || '',
      vehicleModel: selectedBooking.vehicleName || selectedBooking.vehicle?.name || selectedBooking.makeModel || 'Fleet Vehicle',
      plateNumber: selectedBooking.plateNumber || selectedBooking.vehicle?.registrationNumber || 'TS-09-EX-1001',
      pickupLocation: selectedBooking.pickupLocation || `${activeBranchName} Hub`,
      dropoffLocation: selectedBooking.dropoffLocation || `${activeBranchName} City Center`,
      scheduledAt: selectedBooking.scheduledAt ? new Date(selectedBooking.scheduledAt).toLocaleString() : 'Today, Flexible',
      fare: Number(selectedBooking.pricingSnapshot?.total || selectedBooking.totalAmount || 2200),
      status: selectedBooking.status || 'Assigned',
    };
  }, [selectedBooking, activeBranchName]);

  // Phase 3: QR tokens are server-issued only — no local deterministic codes.
  // Verification always calls the server (`validateHandshakeCode` is server-only).

  // Master & Canvas Signature states
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [savedMasterSig, setSavedMasterSig] = useState<string | null>(null);
  const [sigMode, setSigMode] = useState<'saved' | 'canvas'>('saved');
  const [driverSigUrl, setDriverSigUrl] = useState<string | undefined>(undefined);
  const [showDocModal, setShowDocModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [staffPickupRecord, setStaffPickupRecord] = useState<any>(null);
  const [staffReturnRecord, setStaffReturnRecord] = useState<any>(null);

  // Pre-Trip Inspection State
  const [preTrip, setPreTrip] = useState({
    odometerKm: activeBranchId === 'bengaluru' ? 8900 : activeBranchId === 'hyderabad' ? 18500 : 15300,
    fuelLevelPct: 100,
    interiorClean: true,
    spareWheel: true,
    toolKit: true,
    acLights: true,
    notes: 'Pre-trip digital handover verified clean',
    photos: [] as string[],
    passCodeInput: '',
    passCodeVerified: false,
    signed: false,
  });

  // Post-Trip Inspection State
  const [postTrip, setPostTrip] = useState({
    odometerEndKm: (activeBranchId === 'bengaluru' ? 8900 : activeBranchId === 'hyderabad' ? 18500 : 15300) + 140,
    fuelEndPct: 85,
    interiorClean: true,
    newScratches: 'No new body scratches or dents reported.',
    extraCharges: 0,
    photos: [] as string[],
    returnPassCodeInput: '',
    returnCodeVerified: false,
    signed: false,
  });

  // Distance calculation
  const distanceDrivenKm = useMemo(() => {
    return Math.max(0, Number(postTrip.odometerEndKm || 0) - Number(preTrip.odometerKm || 0));
  }, [postTrip.odometerEndKm, preTrip.odometerKm]);

  // Load signatures & persisted handover data from IndexedDB / localStorage when selected booking changes
  useEffect(() => {
    const masterSig = getSavedMasterSignature('staff');
    if (masterSig) {
      setSavedMasterSig(masterSig);
      setDriverSigUrl(masterSig);
      setSigMode('saved');
    }

    const loadInspectionHistory = async () => {
      // 1. Pickup inspection history
      const pickData =
        (await getHandoverMedia(`wh-handover-pickup-${contractInfo.id}`)) ||
        (await getHandoverMedia(`wh-handover-pickup-${contractInfo.bookingNumber}`));

      let pickLs: any = null;
      try {
        const byId = localStorage.getItem(`wh-handover-pickup-${contractInfo.id}`);
        const byNum = localStorage.getItem(`wh-handover-pickup-${contractInfo.bookingNumber}`);
        if (byId) pickLs = JSON.parse(byId);
        else if (byNum) pickLs = JSON.parse(byNum);
      } catch {}

      const finalPick = pickData || pickLs;
      if (finalPick) setStaffPickupRecord(finalPick);

      if (pickData) {
        setPreTrip((prev) => ({
          ...prev,
          odometerKm: pickData.odometerKm || pickData.odometer || prev.odometerKm,
          fuelLevelPct: pickData.fuelLevelPct ?? pickData.fuelLevel ?? prev.fuelLevelPct,
          interiorClean: pickData.interiorClean ?? prev.interiorClean,
          notes: pickData.exteriorNotes || pickData.notes || prev.notes,
          photos: pickData.photos || prev.photos,
          signed: true,
          passCodeVerified: true,
        }));
      } else {
        setPreTrip((prev) => ({ ...prev, signed: false, passCodeVerified: false }));
      }

      // 2. Return & Post-Trip inspection history
      const retData =
        (await getHandoverMedia(`wh-handover-return-${contractInfo.id}`)) ||
        (await getHandoverMedia(`wh-handover-return-${contractInfo.bookingNumber}`));

      const dPostData =
        (await getHandoverMedia(`wh-handover-driver-posttrip-${contractInfo.id}`)) ||
        (await getHandoverMedia(`wh-handover-driver-posttrip-${contractInfo.bookingNumber}`));

      let retLs: any = null;
      let dPostLs: any = null;
      try {
        const byId = localStorage.getItem(`wh-handover-return-${contractInfo.id}`);
        const byNum = localStorage.getItem(`wh-handover-return-${contractInfo.bookingNumber}`);
        if (byId) retLs = JSON.parse(byId);
        else if (byNum) retLs = JSON.parse(byNum);

        const dpById = localStorage.getItem(`wh-handover-driver-posttrip-${contractInfo.id}`);
        const dpByNum = localStorage.getItem(`wh-handover-driver-posttrip-${contractInfo.bookingNumber}`);
        if (dpById) dPostLs = JSON.parse(dpById);
        else if (dpByNum) dPostLs = JSON.parse(dpByNum);
      } catch {}

      const finalRet = retData || retLs;
      if (finalRet) setStaffReturnRecord(finalRet);

      const activePost = dPostData || dPostLs || finalRet;
      if (activePost) {
        setPostTrip((prev) => ({
          ...prev,
          odometerEndKm: activePost.odometerEndKm || activePost.odometer || prev.odometerEndKm,
          fuelEndPct: activePost.fuelEndPct ?? activePost.fuelLevel ?? prev.fuelEndPct,
          interiorClean: activePost.interiorClean ?? prev.interiorClean,
          newScratches: activePost.newScratches || activePost.exteriorNotes || activePost.notes || prev.newScratches,
          extraCharges: activePost.extraCharges || prev.extraCharges,
          photos: activePost.photos || prev.photos,
          signed: true,
          returnCodeVerified: true,
        }));
      } else {
        setPostTrip((prev) => ({ ...prev, signed: false, returnCodeVerified: false }));
      }
    };

    loadInspectionHistory();
  }, [contractInfo.id, contractInfo.bookingNumber]);

  // Realtime synchronization listener across Admin, Customer, and Driver portals
  useEffect(() => {
    const unsubscribe = subscribeHandoverRealtimeEvent((event) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });

      if (event.bookingId === contractInfo.id || event.bookingNumber === contractInfo.bookingNumber) {
        if (event.type === 'PICKUP_SAVED' && event.handoverData) {
          toast(`⚡ Realtime Sync: Pre-Trip Inspection updated for Booking #${event.bookingNumber}`, 'ok');
          setPreTrip((prev) => ({ ...prev, ...event.handoverData, signed: true, passCodeVerified: true }));
        }
        if ((event.type === 'RETURN_SAVED' || event.type === 'RETURN_VERIFIED') && event.handoverData) {
          toast(`⚡ Realtime Sync: Post-Trip Return Inspection updated for Booking #${event.bookingNumber}`, 'ok');
          setPostTrip((prev) => ({ ...prev, ...event.handoverData, signed: true, returnCodeVerified: true }));
        }
        if (event.type === 'QR_SCANNED') {
          toast(`⚡ Customer scanned Verification QR Pass for Booking #${event.bookingNumber}!`, 'ok');
          setPreTrip((prev) => ({ ...prev, passCodeVerified: true }));
        }
      }
    });
    return () => unsubscribe();
  }, [contractInfo.id, contractInfo.bookingNumber, queryClient, toast]);

  // Canvas drawing functions
  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    setIsDrawing(true);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const rect = canvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      if (ctx) {
        ctx.strokeStyle = '#4f46e5';
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(clientX - rect.left, clientY - rect.top);
      }
    }
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const rect = canvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      if (ctx) {
        ctx.lineTo(clientX - rect.left, clientY - rect.top);
        ctx.stroke();
      }
    }
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  };

  // Image Upload Handler
  const handleAddPhotos = (isPreTrip: boolean) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      const compressed = await compressImageFile(file);
      if (compressed) {
        if (isPreTrip) {
          setPreTrip((prev) => ({ ...prev, photos: [...prev.photos, compressed] }));
        } else {
          setPostTrip((prev) => ({ ...prev, photos: [...prev.photos, compressed] }));
        }
      }
    }
    e.target.value = '';
    toast('📷 Inspection photo attached & compressed', 'ok');
  };

  // Verify Pickup Pass Code (server-only verification)
  const handleVerifyPickupPassCode = async () => {
    const code = preTrip.passCodeInput.trim();
    if (!code) {
      toast('Please enter the customer pickup pass code', 'danger');
      return;
    }
    const res = await validateHandshakeCode(code, false, contractInfo.bookingNumber);
    if (!res.valid) {
      toast(res.error || 'Invalid Pickup Verification Code', 'danger');
      return;
    }
    setPreTrip((prev) => ({ ...prev, passCodeVerified: true }));
    toast('✓ Pickup Verification Code Confirmed! Handshake verified.', 'ok');
  };

  // Verify Return Pass Code (server-only verification)
  const handleVerifyReturnPassCode = async () => {
    const code = postTrip.returnPassCodeInput.trim();
    if (!code) {
      toast('Please enter the return verification code', 'danger');
      return;
    }
    const res = await validateHandshakeCode(code, true, contractInfo.bookingNumber);
    if (!res.valid) {
      toast(res.error || 'Invalid Return Verification Code', 'danger');
      return;
    }
    setPostTrip((prev) => ({ ...prev, returnCodeVerified: true }));
    toast('✓ Return Pass Code Confirmed & Vehicle Dropoff Verified!', 'ok');
  };

  // Save Pre-Trip Report & Start Trip
  const handleSavePreTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    let finalSig = driverSigUrl;
    if (sigMode === 'canvas' && canvasRef.current) {
      finalSig = canvasRef.current.toDataURL('image/png');
    }

    const payload = {
      bookingId: contractInfo.id,
      bookingNumber: contractInfo.bookingNumber,
      odometer: preTrip.odometerKm,
      odometerKm: preTrip.odometerKm,
      fuelLevel: preTrip.fuelLevelPct,
      fuelLevelPct: preTrip.fuelLevelPct,
      interiorClean: preTrip.interiorClean,
      spareWheel: preTrip.spareWheel,
      toolKit: preTrip.toolKit,
      acLights: preTrip.acLights,
      notes: preTrip.notes,
      exteriorNotes: preTrip.notes,
      photos: preTrip.photos,
      driverSignatureUrl: finalSig,
      passCodeVerified: preTrip.passCodeVerified,
      inspectedAt: new Date().toISOString(),
      inspectedBy: user?.name || 'Assigned Driver',
      status: 'In Progress',
    };

    try {
      await api('/inspections/staff', {
        method: 'POST',
        body: {
          bookingId: contractInfo.id,
          type: 'pickup',
          checklist: payload,
          media: { photos: preTrip.photos },
          signatures: { driverSignatureUrl: finalSig },
          odometer: Number(preTrip.odometerKm),
          fuelLevel: Number(preTrip.fuelLevelPct),
          notes: preTrip.notes,
          damage: [],
        },
      });
    } catch (err: any) {
      toast(err?.message || 'Failed to save pre-trip inspection to the server', 'danger');
      setSaving(false);
      return;
    }

    // Keep local media as an offline convenience only after server persistence.
    await saveHandoverMedia(`wh-handover-driver-pretrip-${contractInfo.id}`, payload);
    await saveHandoverMedia(`wh-handover-driver-pretrip-${contractInfo.bookingNumber}`, payload);
    await saveHandoverMedia(`wh-handover-pickup-${contractInfo.id}`, payload);
    await saveHandoverMedia(`wh-handover-pickup-${contractInfo.bookingNumber}`, payload);

    try {
      localStorage.setItem(`wh-handover-driver-pretrip-${contractInfo.id}`, JSON.stringify(payload));
      localStorage.setItem(`wh-handover-driver-pretrip-${contractInfo.bookingNumber}`, JSON.stringify(payload));
      localStorage.setItem(`wh-handover-pickup-${contractInfo.id}`, JSON.stringify(payload));
      localStorage.setItem(`wh-handover-pickup-${contractInfo.bookingNumber}`, JSON.stringify(payload));
    } catch {
      /* ignore */
    }

    setStatusOverrides((prev) => ({ ...prev, [contractInfo.id]: 'In Progress', [contractInfo.bookingNumber]: 'In Progress' }));
    setPreTrip((prev) => ({ ...prev, signed: true }));

    // Emit Realtime Event to Admin & Customer
    emitHandoverRealtimeEvent({
      type: 'PICKUP_SAVED',
      bookingId: contractInfo.id,
      bookingNumber: contractInfo.bookingNumber,
      senderRole: 'driver',
      timestamp: new Date().toISOString(),
      handoverData: payload,
    });

    setSaving(false);
    toast('🚀 Pre-Trip Vehicle Inspection Completed & Trip Started! Synced with Admin & Customer.', 'ok');
  };

  // Save Post-Trip Report & Finish Trip
  const handleSavePostTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    let finalSig = driverSigUrl;
    if (sigMode === 'canvas' && canvasRef.current) {
      finalSig = canvasRef.current.toDataURL('image/png');
    }

    const payload = {
      bookingId: contractInfo.id,
      bookingNumber: contractInfo.bookingNumber,
      odometer: postTrip.odometerEndKm,
      odometerEndKm: postTrip.odometerEndKm,
      fuelLevel: postTrip.fuelEndPct,
      fuelEndPct: postTrip.fuelEndPct,
      distanceDrivenKm,
      interiorClean: postTrip.interiorClean,
      notes: postTrip.newScratches,
      newScratches: postTrip.newScratches,
      extraCharges: postTrip.extraCharges,
      photos: postTrip.photos,
      driverSignatureUrl: finalSig,
      returnCodeVerified: postTrip.returnCodeVerified,
      inspectedAt: new Date().toISOString(),
      inspectedBy: user?.name || 'Assigned Driver',
      status: 'Completed',
    };

    try {
      await api('/inspections/staff', {
        method: 'POST',
        body: {
          bookingId: contractInfo.id,
          type: 'return',
          checklist: payload,
          media: { photos: postTrip.photos },
          signatures: { driverSignatureUrl: finalSig },
          odometer: Number(postTrip.odometerEndKm),
          fuelLevel: Number(postTrip.fuelEndPct),
          notes: postTrip.newScratches,
          damage: postTrip.newScratches
            ? [{ description: postTrip.newScratches, charge: Number(postTrip.extraCharges || 0) }]
            : [],
        },
      });
    } catch (err: any) {
      toast(err?.message || 'Failed to save return inspection to the server', 'danger');
      setSaving(false);
      return;
    }

    // Local storage is now only an offline convenience after server persistence.
    await saveHandoverMedia(`wh-handover-driver-posttrip-${contractInfo.id}`, payload);
    await saveHandoverMedia(`wh-handover-driver-posttrip-${contractInfo.bookingNumber}`, payload);
    await saveHandoverMedia(`wh-handover-return-${contractInfo.id}`, payload);
    await saveHandoverMedia(`wh-handover-return-${contractInfo.bookingNumber}`, payload);

    try {
      localStorage.setItem(`wh-handover-driver-posttrip-${contractInfo.id}`, JSON.stringify(payload));
      localStorage.setItem(`wh-handover-driver-posttrip-${contractInfo.bookingNumber}`, JSON.stringify(payload));
      localStorage.setItem(`wh-handover-return-${contractInfo.id}`, JSON.stringify(payload));
      localStorage.setItem(`wh-handover-return-${contractInfo.bookingNumber}`, JSON.stringify(payload));
    } catch {
      /* ignore */
    }

    setStatusOverrides((prev) => ({
      ...prev,
      [contractInfo.id]: 'Completed',
      [contractInfo.bookingNumber]: 'Completed',
    }));
    setPostTrip((prev) => ({ ...prev, signed: true }));

    // Emit Realtime Event to Admin & Customer
    emitHandoverRealtimeEvent({
      type: 'RETURN_SAVED',
      bookingId: contractInfo.id,
      bookingNumber: contractInfo.bookingNumber,
      senderRole: 'driver',
      timestamp: new Date().toISOString(),
      handoverData: payload,
    });

    setSaving(false);
    toast('🏁 Post-Trip Vehicle Inspection Completed & Trip Finished! Synced with Admin & Customer.', 'ok');
  };

  const eSignUrl = `${window.location.origin}/customer/esign/${contractInfo.bookingNumber}`;

  const openBookingDetails = (bId: string) => {
    setSelectedBookingId(bId);
    setViewMode('details');
  };

  if (isLoading) {
    return (
      <div className="p-6 max-w-6xl mx-auto space-y-6">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6 bg-slate-50 min-h-screen pb-16 font-sans">
      {/* ========================================================================= */}
      {/* VIEW 1: MASTER INSPECTION ROSTER TABLE VIEW (DEFAULT INITIAL VIEW)        */}
      {/* ========================================================================= */}
      {viewMode === 'table' && (
        <div className="space-y-6 animate-in fade-in">
          {/* Header */}
          <PageHeader
            title="📋 Vehicle Pre-Trip & Post-Trip Inspection Roster"
            description={`Master Trip Inspection Queue — Active Hub: ${activeBranchName} | Realtime Cross-Portal Synced`}
            actions={
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-3 py-1 bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold text-xs rounded-full">
                  ⚡ Live Cross-Tab Sync
                </span>
              </div>
            }
          />

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Card className="p-4 bg-white border border-slate-200 shadow-xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Assigned Rides</span>
              <span className="text-2xl font-black text-slate-900 mt-1 block">{branchBookings.length} Trips</span>
              <span className="text-xs text-indigo-600 font-bold mt-0.5 block">Active Roster Queue</span>
            </Card>

            <Card className="p-4 bg-white border border-slate-200 shadow-xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Ready for Pre-Trip</span>
              <span className="text-2xl font-black text-amber-600 mt-1 block">
                {branchBookings.filter((b: any) => b.status === 'Assigned' || b.status === 'Accepted').length}
              </span>
              <span className="text-xs text-amber-700 font-medium mt-0.5 block">Pending Pre-Trip Inspection</span>
            </Card>

            <Card className="p-4 bg-white border border-slate-200 shadow-xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">In Progress Rides</span>
              <span className="text-2xl font-black text-sky-600 mt-1 block">
                {branchBookings.filter((b: any) => b.status === 'In Progress' || b.status === 'Arrived').length}
              </span>
              <span className="text-xs text-sky-700 font-medium mt-0.5 block">Active Passengers En Route</span>
            </Card>

            <Card className="p-4 bg-white border border-slate-200 shadow-xs">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Completed Trips</span>
              <span className="text-2xl font-black text-emerald-600 mt-1 block">
                {branchBookings.filter((b: any) => b.status === 'Completed').length}
              </span>
              <span className="text-xs text-emerald-700 font-medium mt-0.5 block">Inspected & Closed</span>
            </Card>
          </div>

          {/* Search & Filter Header Bar */}
          <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              {/* Search Bar */}
              <div className="relative flex-1 max-w-md">
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="🔍 Search by Booking #, Customer Name, Phone, Vehicle or Plate..."
                  className="bg-slate-50 border-slate-300 text-xs text-slate-900 pl-3 font-medium"
                />
              </div>

              {/* Status Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
                {[
                  { id: 'all', label: `All Trips (${branchBookings.length})` },
                  { id: 'assigned', label: 'Ready for Pre-Trip' },
                  { id: 'in_progress', label: 'In Progress (Started)' },
                  { id: 'completed', label: 'Completed' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilterStatus(f.id as any)}
                    className={`px-3 py-1.5 rounded-lg border transition-all ${
                      filterStatus === f.id
                        ? 'bg-brand-600 text-white border-brand-600 shadow-xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Master Roster Data Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-[#f7f9f8] text-slate-700 font-extrabold uppercase text-[10px] tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="p-3.5">Booking Ref</th>
                    <th className="p-3.5">Customer Details</th>
                    <th className="p-3.5">Assigned Vehicle</th>
                    <th className="p-3.5">Pickup & Drop Hub</th>
                    <th className="p-3.5 text-center">Duty Status</th>
                    <th className="p-3.5 text-center">Inspection Desk Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white font-sans">
                  {filteredBookings.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center bg-slate-50 text-slate-500 font-bold">
                        No assigned inspection records found matching criteria for {activeBranchName}.
                      </td>
                    </tr>
                  ) : (
                    filteredBookings.map((b: any) => {
                      const bId = b._id || b.bookingNumber;
                      const isSelected = selectedBookingId === bId;

                      return (
                        <tr
                          key={bId}
                          onClick={() => openBookingDetails(bId)}
                          className={`hover:bg-slate-50 cursor-pointer transition-colors ${
                            isSelected ? 'bg-indigo-50/60 font-semibold' : ''
                          }`}
                        >
                          <td className="p-3.5">
                            <span className="px-2.5 py-1 bg-slate-900 text-amber-400 font-mono font-extrabold text-xs rounded-lg block w-fit">
                              {b.bookingNumber}
                            </span>
                            <span className="text-[10px] text-slate-400 block mt-1">
                              {b.scheduledAt ? new Date(b.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Flexible'}
                            </span>
                          </td>

                          <td className="p-3.5">
                            <span className="font-extrabold text-slate-900 block text-xs">
                              {b.customerName || b.customer?.name || 'Customer'}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 font-medium block">
                              {b.customerPhone || b.customer?.phone || '+91 98765 43210'}
                            </span>
                          </td>

                          <td className="p-3.5">
                            <span className="font-bold text-slate-800 block text-xs">
                              {b.vehicleName || b.vehicle?.name || 'Assigned Vehicle'}
                            </span>
                            <span className="text-[11px] font-mono font-bold text-amber-700 block">
                              {b.plateNumber || b.vehicle?.registrationNumber || 'TS-09-EX-1001'}
                            </span>
                          </td>

                          <td className="p-3.5 max-w-[200px]">
                            <span className="text-slate-900 font-bold block truncate text-[11px]">
                              📍 {b.pickupLocation || b.trip?.pickup || `${activeCity} Hub`}
                            </span>
                            <span className="text-slate-400 block truncate text-[10px]">
                              🏁 {b.dropoffLocation || b.trip?.drop || `${activeCity} Center`}
                            </span>
                          </td>

                          <td className="p-3.5 text-center">
                            <span
                              className={`px-3 py-1 text-[11px] font-extrabold rounded-full inline-block ${
                                b.status === 'Completed'
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : b.status === 'In Progress'
                                  ? 'bg-sky-100 text-sky-800 border border-sky-300'
                                  : 'bg-amber-100 text-amber-800 border border-amber-300'
                              }`}
                            >
                              {b.status || 'Assigned'}
                            </span>
                          </td>

                          <td className="p-3.5 text-center">
                            <Button
                              onClick={(e) => {
                                e.stopPropagation();
                                openBookingDetails(bId);
                              }}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold px-3 py-1.5 shadow-xs rounded-lg"
                            >
                              🔍 Inspect & Open Details →
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: SELECTED TRIP DETAILED INSPECTION & AGREEMENT WORKSPACE           */}
      {/* ========================================================================= */}
      {viewMode === 'details' && (
        <div className="space-y-6 animate-in fade-in">
          {/* Top Bar with Back Button & Selected Booking Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center gap-3">
              <Button
                onClick={() => setViewMode('table')}
                className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-xs flex items-center gap-1.5"
              >
                <span>← Back to Roster Table</span>
              </Button>

              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 font-mono font-extrabold text-xs rounded">
                    {contractInfo.bookingNumber}
                  </span>
                  <h2 className="text-base font-extrabold text-slate-900">{contractInfo.customerName}</h2>
                </div>
                <p className="text-xs text-slate-500 font-mono">
                  {contractInfo.vehicleModel} ({contractInfo.plateNumber}) • {contractInfo.phone}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`px-3 py-1 text-xs font-extrabold rounded-full ${
                  contractInfo.status === 'Completed'
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                    : contractInfo.status === 'In Progress'
                    ? 'bg-sky-100 text-sky-800 border border-sky-300'
                    : 'bg-amber-100 text-amber-800 border border-amber-300'
                }`}
              >
                Status: {contractInfo.status}
              </span>

              <Button
                onClick={() => setShowDocModal(true)}
                className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs shadow-xs"
              >
                📄 PDF Preview
              </Button>
            </div>
          </div>

          {/* Sub-Tab Navigation Bar */}
          <div className="flex border-b border-slate-200 overflow-x-auto space-x-2 text-xs font-bold bg-white p-2 rounded-xl shadow-xs">
            <button
              type="button"
              onClick={() => setActiveStage('pretrip')}
              className={`px-4 py-2.5 rounded-lg transition-all flex items-center gap-2 ${
                activeStage === 'pretrip'
                  ? 'bg-indigo-600 text-white font-extrabold shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span>🚀 1. Pre-Trip Inspection (Trip Start)</span>
              {preTrip.signed && <span className="px-1.5 py-0.2 bg-emerald-400 text-slate-950 text-[9px] font-black rounded">DONE ✓</span>}
            </button>

            <button
              type="button"
              onClick={() => setActiveStage('posttrip')}
              className={`px-4 py-2.5 rounded-lg transition-all flex items-center gap-2 ${
                activeStage === 'posttrip'
                  ? 'bg-amber-600 text-white font-extrabold shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span>🏁 2. Post-Trip Inspection (Trip End)</span>
              {postTrip.signed && <span className="px-1.5 py-0.2 bg-emerald-400 text-slate-950 text-[9px] font-black rounded">DONE ✓</span>}
            </button>

            <button
              type="button"
              onClick={() => setActiveStage('contract')}
              className={`px-4 py-2.5 rounded-lg transition-all flex items-center gap-2 ${
                activeStage === 'contract'
                  ? 'bg-slate-900 text-white font-extrabold shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span>📑 3. Digital Contract & E-Sign PDF</span>
            </button>
          </div>

          {/* TAB 1: PRE-TRIP INSPECTION (TRIP START) */}
          {activeStage === 'pretrip' && (
            <div className="space-y-6">
              {/* Read-Only Staff Pickup Station Inspection Record for Driver Transparency */}
              <div className="rounded-2xl border border-teal-200 bg-teal-50/40 p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-teal-200 pb-2">
                  <span className="text-xs font-bold text-teal-900 flex items-center gap-1.5">
                    <span>🚗</span> 3. Staff Pickup Station Inspection Record (Logged by Hub Staff)
                  </span>
                  <span className="text-[10px] font-extrabold uppercase bg-teal-100 text-teal-800 px-2 py-0.5 rounded-full border border-teal-300">
                    Read-Only Station Log
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="bg-white p-3 rounded-xl border border-teal-100 space-y-0.5">
                    <span className="text-[10px] text-slate-500 font-bold block">Station Starting Odometer</span>
                    <span className="text-sm font-extrabold text-slate-900 font-mono">
                      {staffPickupRecord?.odometer ?? staffPickupRecord?.odometerKm ?? 12450} KM
                    </span>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-teal-100 space-y-0.5">
                    <span className="text-[10px] text-slate-500 font-bold block">Station Starting Fuel Level</span>
                    <span className="text-sm font-extrabold text-emerald-700 font-mono">
                      {staffPickupRecord?.fuelLevel ?? staffPickupRecord?.fuelLevelPct ?? 80}% Full
                    </span>
                  </div>
                </div>

                {staffPickupRecord?.notes && (
                  <div className="bg-white p-3 rounded-xl border border-teal-100 text-xs">
                    <span className="text-[10px] text-slate-400 font-bold block">Staff Remarks:</span>
                    <p className="text-slate-800 font-medium">{staffPickupRecord.notes}</p>
                  </div>
                )}

                {staffPickupRecord?.videoUrl && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                      <span>📹</span> 360° Inspection Video Recorded by Station Staff
                    </span>
                    <video src={staffPickupRecord.videoUrl} controls className="w-full max-h-48 rounded-xl border border-slate-300 object-cover bg-black" />
                  </div>
                )}
              </div>

              {/* Driver Pre-Trip Form */}
              <Card className="p-6 space-y-5 bg-white border border-slate-200 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                      <span>🚀</span> 4. Pre-Trip Vehicle Inspection & Handover Checklist
                    </CardTitle>
                    <CardDescription>Record starting odometer KM, fuel level %, safety kit check, and driver signature before starting ride</CardDescription>
                  </div>

                  <span className={`px-3 py-1 text-xs font-bold rounded-full ${
                    preTrip.signed ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-800 border border-amber-300'
                  }`}>
                    {preTrip.signed ? '✓ Pre-Trip Verified & Signed' : 'Awaiting Driver Inspection'}
                  </span>
                </div>

              <form onSubmit={handleSavePreTrip} className="space-y-5 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="field-label font-bold text-slate-800">Start Odometer Reading (KM) *</label>
                    <Input
                      type="number"
                      required
                      value={preTrip.odometerKm}
                      onChange={(e) => setPreTrip({ ...preTrip, odometerKm: Number(e.target.value) })}
                      className="font-mono text-sm font-bold"
                    />
                  </div>

                  <div>
                    <label className="field-label font-bold text-slate-800">Initial Fuel Level (%) *</label>
                    <div className="flex items-center gap-3 mt-1">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={preTrip.fuelLevelPct}
                        onChange={(e) => setPreTrip({ ...preTrip, fuelLevelPct: Number(e.target.value) })}
                        className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                      />
                      <span className="font-mono font-black text-indigo-700 text-sm min-w-[50px]">{preTrip.fuelLevelPct}%</span>
                    </div>
                  </div>

                  <div>
                    <label className="field-label font-bold text-slate-800">Interior Cleanliness</label>
                    <select
                      value={preTrip.interiorClean ? 'Clean' : 'Dirty'}
                      onChange={(e) => setPreTrip({ ...preTrip, interiorClean: e.target.value === 'Clean' })}
                      className="w-full h-10 px-3 border border-slate-300 rounded-xl bg-white text-slate-900 font-bold outline-none"
                    >
                      <option value="Clean">Sanitized & Clean ✓</option>
                      <option value="Dirty">Requires Vacuuming</option>
                    </select>
                  </div>
                </div>

                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <span className="font-extrabold text-slate-900 block uppercase text-[10px] tracking-wider">Mandatory Pre-Trip Safety Equipment Check</span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="flex items-center gap-2 cursor-pointer select-none bg-white p-2.5 rounded-xl border border-slate-200">
                      <input
                        type="checkbox"
                        checked={preTrip.spareWheel}
                        onChange={(e) => setPreTrip({ ...preTrip, spareWheel: e.target.checked })}
                        className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                      />
                      <span className="font-bold text-slate-800">Spare Wheel & Jack ✓</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer select-none bg-white p-2.5 rounded-xl border border-slate-200">
                      <input
                        type="checkbox"
                        checked={preTrip.toolKit}
                        onChange={(e) => setPreTrip({ ...preTrip, toolKit: e.target.checked })}
                        className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                      />
                      <span className="font-bold text-slate-800">Tool Kit & First Aid ✓</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer select-none bg-white p-2.5 rounded-xl border border-slate-200">
                      <input
                        type="checkbox"
                        checked={preTrip.acLights}
                        onChange={(e) => setPreTrip({ ...preTrip, acLights: e.target.checked })}
                        className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                      />
                      <span className="font-bold text-slate-800">AC, Lights & Wiper OK ✓</span>
                    </label>
                  </div>
                </div>

                <div>
                  <label className="field-label font-bold text-slate-800">Pre-existing Body Scratches & Dents Notes</label>
                  <textarea
                    rows={2}
                    value={preTrip.notes}
                    onChange={(e) => setPreTrip({ ...preTrip, notes: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-300 rounded-xl text-slate-900 outline-none focus:border-indigo-600"
                    placeholder="Note pre-existing body scratches..."
                  />
                </div>

                <div className="space-y-2">
                  <label className="field-label font-bold text-slate-800 block">Pre-Trip Vehicle Inspection Photos</label>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="cursor-pointer inline-flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-4 py-2.5 rounded-xl font-bold text-xs shadow-xs">
                      <span>📸 Attach Photo</span>
                      <input type="file" accept="image/*" multiple onChange={handleAddPhotos(true)} className="hidden" />
                    </label>
                    <span className="text-slate-500 text-[11px]">Attach bumper, dashboard, tire & odometer photos ({preTrip.photos.length} uploaded)</span>
                  </div>

                  {preTrip.photos.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {preTrip.photos.map((url, i) => (
                        <img key={i} src={url} alt={`Pre-trip ${i}`} className="w-16 h-16 object-cover rounded-xl border border-slate-300 shadow-xs" />
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-indigo-50/70 border border-indigo-200 p-4 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-indigo-950 uppercase text-[10px] tracking-wider">Customer Pickup Pass Code</span>
                    <span className="text-xs font-bold text-indigo-700">Server-issued QR — verified online</span>
                  </div>

                  <div className="flex items-center gap-3">
                    <Input
                      value={preTrip.passCodeInput}
                      onChange={(e) => setPreTrip({ ...preTrip, passCodeInput: e.target.value })}
                      placeholder="Enter Customer Pickup Pass Code"
                      className="bg-white border-indigo-300 font-mono font-extrabold text-sm max-w-xs"
                    />
                    <Button
                      type="button"
                      onClick={handleVerifyPickupPassCode}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
                    >
                      {preTrip.passCodeVerified ? '✓ Code Verified' : 'Verify Code'}
                    </Button>
                  </div>
                </div>

                <div className="space-y-3 border-t border-slate-200 pt-3">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-900 block">Driver / Representative Signature Sign-off</label>
                    <button type="button" onClick={clearCanvas} className="text-slate-500 hover:text-slate-800 text-[11px] font-bold">Clear Canvas</button>
                  </div>

                  {savedMasterSig && (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => { setSigMode('saved'); setDriverSigUrl(savedMasterSig); }}
                        className={`px-3 py-1.5 rounded-lg font-bold text-xs border ${
                          sigMode === 'saved' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        ✓ Use Profile Master E-Signature
                      </button>
                      <button
                        type="button"
                        onClick={() => setSigMode('canvas')}
                        className={`px-3 py-1.5 rounded-lg font-bold text-xs border ${
                          sigMode === 'canvas' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        Draw New Signature
                      </button>
                    </div>
                  )}

                  {sigMode === 'saved' && savedMasterSig ? (
                    <div className="bg-slate-50 border border-indigo-200 rounded-xl p-3 flex flex-col items-center">
                      <span className="text-[10px] font-bold text-indigo-700 mb-1">✓ Master Saved E-Signature from Profile</span>
                      <img src={savedMasterSig} alt="Master Sig" className="h-14 object-contain" />
                    </div>
                  ) : (
                    <div className="bg-white rounded-xl border border-slate-300 p-2 flex justify-center">
                      <canvas
                        ref={canvasRef}
                        width={460}
                        height={120}
                        onMouseDown={startDrawing}
                        onMouseMove={draw}
                        onMouseUp={stopDrawing}
                        onMouseLeave={stopDrawing}
                        onTouchStart={startDrawing}
                        onTouchMove={draw}
                        onTouchEnd={stopDrawing}
                        className="w-full max-w-[460px] h-[120px] cursor-crosshair bg-slate-50 border border-slate-200 rounded-lg touch-none"
                      />
                    </div>
                  )}
                </div>

                <div className="flex justify-end pt-2">
                  <Button
                    type="submit"
                    loading={saving}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs shadow-md px-6 py-3 rounded-xl"
                  >
                    🚀 Save Pre-Trip Inspection Report & Start Passenger Ride →
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        )}

          {/* TAB 2: POST-TRIP INSPECTION (TRIP END) */}
          {activeStage === 'posttrip' && (
            <div className="space-y-6">
              {/* Read-Only Staff Return Station Inspection Record for Driver Transparency */}
              <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                  <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                    <span>🏁</span> 7. Staff Vehicle Return Inspection Record (Logged by Station Staff)
                  </span>
                  <span className="text-[10px] font-extrabold uppercase bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full border border-amber-300">
                    Read-Only Station Dropoff Log
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="bg-white p-3 rounded-xl border border-amber-100 space-y-0.5">
                    <span className="text-[10px] text-slate-500 font-bold block">Station Ending Odometer</span>
                    <span className="text-sm font-extrabold text-slate-900 font-mono">
                      {staffReturnRecord?.odometer ?? staffReturnRecord?.odometerEndKm ?? 12680} KM
                    </span>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-amber-100 space-y-0.5">
                    <span className="text-[10px] text-slate-500 font-bold block">Station Return Fuel Level</span>
                    <span className="text-sm font-extrabold text-emerald-700 font-mono">
                      {staffReturnRecord?.fuelLevel ?? staffReturnRecord?.fuelEndPct ?? 75}%
                    </span>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-amber-100 space-y-0.5">
                    <span className="text-[10px] text-slate-500 font-bold block">Station Distance Tracked</span>
                    <span className="text-sm font-extrabold text-indigo-700 font-mono">
                      {Math.max(0, (staffReturnRecord?.odometer ?? 12680) - (staffPickupRecord?.odometer ?? 12450))} KM
                    </span>
                  </div>
                </div>

                {staffReturnRecord?.notes && (
                  <div className="bg-white p-3 rounded-xl border border-amber-100 text-xs">
                    <span className="text-[10px] text-slate-400 font-bold block">Staff Damage & Return Remarks:</span>
                    <p className="text-slate-800 font-medium">{staffReturnRecord.notes}</p>
                  </div>
                )}

                {staffReturnRecord?.videoUrl && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                      <span>📹</span> 360° Return Inspection Video Recorded by Station Staff
                    </span>
                    <video src={staffReturnRecord.videoUrl} controls className="w-full max-h-48 rounded-xl border border-slate-300 object-cover bg-black" />
                  </div>
                )}
              </div>

              {/* Driver Post-Trip Form */}
              <Card className="p-6 space-y-5 bg-white border border-slate-200 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                      <span>🏁</span> 6. Post-Trip Vehicle Return Inspection & Dropoff
                    </CardTitle>
                    <CardDescription>Record final odometer KM, fuel level %, distance driven, new scratch audit, and finish trip</CardDescription>
                  </div>

                  <span className={`px-3 py-1 text-xs font-bold rounded-full ${
                    postTrip.signed ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-800 border border-amber-300'
                  }`}>
                    {postTrip.signed ? '✓ Post-Trip Verified & Finished' : 'Awaiting Post-Trip Inspection'}
                  </span>
                </div>

              <form onSubmit={handleSavePostTrip} className="space-y-5 text-xs">
                <div className="bg-amber-50/80 border border-amber-200 p-4 rounded-2xl grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-amber-900 block">Start Odometer Reading</span>
                    <span className="text-lg font-black text-slate-900 font-mono">{preTrip.odometerKm} KM</span>
                  </div>

                  <div>
                    <span className="text-[10px] font-bold uppercase text-amber-900 block">Final Return Odometer</span>
                    <Input
                      type="number"
                      required
                      value={postTrip.odometerEndKm}
                      onChange={(e) => setPostTrip({ ...postTrip, odometerEndKm: Number(e.target.value) })}
                      className="font-mono text-sm font-bold bg-white mt-1"
                    />
                  </div>

                  <div className="bg-white p-3 rounded-xl border border-amber-300 flex flex-col justify-center">
                    <span className="text-[10px] font-extrabold uppercase text-amber-800">Total Distance Logged</span>
                    <span className="text-xl font-black text-amber-700 font-mono">{distanceDrivenKm} KM</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="field-label font-bold text-slate-800">Final Fuel Level (%) *</label>
                    <div className="flex items-center gap-3 mt-1">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={postTrip.fuelEndPct}
                        onChange={(e) => setPostTrip({ ...postTrip, fuelEndPct: Number(e.target.value) })}
                        className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-amber-600"
                      />
                      <span className="font-mono font-black text-amber-700 text-sm min-w-[50px]">{postTrip.fuelEndPct}%</span>
                    </div>
                  </div>

                  <div>
                    <label className="field-label font-bold text-slate-800">Interior Condition</label>
                    <select
                      value={postTrip.interiorClean ? 'Clean' : 'Dirty'}
                      onChange={(e) => setPostTrip({ ...postTrip, interiorClean: e.target.value === 'Clean' })}
                      className="w-full h-10 px-3 border border-slate-300 rounded-xl bg-white text-slate-900 font-bold outline-none"
                    >
                      <option value="Clean">Clean & Sanitized ✓</option>
                      <option value="Dirty">Spills / Deep Wash Required</option>
                    </select>
                  </div>

                  <div>
                    <label className="field-label font-bold text-slate-800">Toll & Extra Charges (₹)</label>
                    <Input
                      type="number"
                      value={postTrip.extraCharges}
                      onChange={(e) => setPostTrip({ ...postTrip, extraCharges: Number(e.target.value) })}
                      className="font-mono text-sm font-bold"
                      placeholder="0.00"
                    />
                  </div>
                </div>

                <div>
                  <label className="field-label font-bold text-slate-800">Post-Trip New Damage Audit & Remarks</label>
                  <textarea
                    rows={2}
                    value={postTrip.newScratches}
                    onChange={(e) => setPostTrip({ ...postTrip, newScratches: e.target.value })}
                    className="w-full p-3 bg-white border border-slate-300 rounded-xl text-slate-900 outline-none focus:border-amber-600"
                    placeholder="Audit exterior for new dents, scratches, or missing accessories..."
                  />
                </div>

                <div className="space-y-2">
                  <label className="field-label font-bold text-slate-800 block">Post-Trip Vehicle Return Photos</label>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="cursor-pointer inline-flex items-center gap-2 bg-amber-700 hover:bg-amber-800 text-white px-4 py-2.5 rounded-xl font-bold text-xs shadow-xs">
                      <span>📸 Attach Dropoff Photo</span>
                      <input type="file" accept="image/*" multiple onChange={handleAddPhotos(false)} className="hidden" />
                    </label>
                    <span className="text-slate-500 text-[11px]">Attach final vehicle parking photos ({postTrip.photos.length} uploaded)</span>
                  </div>

                  {postTrip.photos.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {postTrip.photos.map((url, i) => (
                        <img key={i} src={url} alt={`Post-trip ${i}`} className="w-16 h-16 object-cover rounded-xl border border-slate-300 shadow-xs" />
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-amber-50/70 border border-amber-200 p-4 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-amber-950 uppercase text-[10px] tracking-wider">Customer Return Dropoff Pass Code</span>
                    <span className="text-xs font-bold text-amber-700">Server-issued QR — verified online</span>
                  </div>

                  <div className="flex items-center gap-3">
                    <Input
                      value={postTrip.returnPassCodeInput}
                      onChange={(e) => setPostTrip({ ...postTrip, returnPassCodeInput: e.target.value })}
                      placeholder="Enter Return Verification Code"
                      className="bg-white border-amber-300 font-mono font-extrabold text-sm max-w-xs"
                    />
                    <Button
                      type="button"
                      onClick={handleVerifyReturnPassCode}
                      className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs"
                    >
                      {postTrip.returnCodeVerified ? '✓ Code Verified' : 'Verify Code'}
                    </Button>
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button
                    type="submit"
                    loading={saving}
                    className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs shadow-md px-6 py-3 rounded-xl"
                  >
                    🏁 Complete Post-Trip Inspection & Complete Ride →
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        )}

          {/* TAB 3: DIGITAL CONTRACT & E-SIGN PDF */}
          {activeStage === 'contract' && (
            <Card className="p-6 space-y-4 bg-white border border-slate-200 shadow-xs">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>📑</span> Digital Rental Agreement Document & Signature Archival
                </CardTitle>
                <CardDescription>Preview tri-party legally binding agreement document with driver, customer, and admin signatures</CardDescription>
              </div>

              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3 text-xs">
                <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                  <span className="font-bold text-slate-600">Booking Reference:</span>
                  <span className="font-mono font-extrabold text-slate-900">{contractInfo.bookingNumber}</span>
                </div>

                <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                  <span className="font-bold text-slate-600">Customer Public E-Sign URL:</span>
                  <a href={eSignUrl} target="_blank" rel="noreferrer" className="text-indigo-600 font-bold underline">
                    {eSignUrl}
                  </a>
                </div>

                <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                  <span className="font-bold text-slate-600">Pre-Trip Inspection Status:</span>
                  <span className="font-bold text-emerald-700">{preTrip.signed ? '✓ Completed & Signed' : 'Pending'}</span>
                </div>

                <div className="flex justify-between items-center">
                  <span className="font-bold text-slate-600">Post-Trip Inspection Status:</span>
                  <span className="font-bold text-amber-700">{postTrip.signed ? '✓ Completed & Signed' : 'Pending'}</span>
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <Button
                  onClick={() => setShowDocModal(true)}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold text-xs shadow-xs"
                >
                  📥 Launch Full PDF Agreement Preview & Print
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Printable Agreement Document Modal */}
      {showDocModal && (
        <DigitalRentalAgreementDocument
          bookingNumber={contractInfo.bookingNumber}
          customerName={contractInfo.customerName}
          customerPhone={contractInfo.phone}
          vehicleModel={contractInfo.vehicleModel}
          plateNumber={contractInfo.plateNumber}
          pickupLocation={contractInfo.pickupLocation}
          scheduledAt={contractInfo.scheduledAt}
          totalFare={contractInfo.fare}
          driverName={user?.name || 'Fleet Executive'}
          driverSignatureUrl={driverSigUrl}
          adminSignatureUrl={getSavedMasterSignature() || undefined}
          companyName={(companySettings as any)?.companyName}
          companyAddress={(companySettings as any)?.address}
          companyPhone={(companySettings as any)?.contactPhone}
          companyEmail={(companySettings as any)?.contactEmail}
          companyTaxId={(companySettings as any)?.taxId}
          customerSignatureUrl={getContractSignature(contractInfo.bookingNumber, contractInfo.bookingNumber, contractInfo.phone).signatureUrl}
          preTripChecklist={{
            fuelLevelPct: preTrip.fuelLevelPct,
            odometerKm: preTrip.odometerKm,
            interiorClean: preTrip.interiorClean,
            exteriorScratches: [preTrip.notes],
            inspectedAt: new Date().toLocaleString(),
          }}
          onClose={() => setShowDocModal(false)}
        />
      )}
    </div>
  );
};
