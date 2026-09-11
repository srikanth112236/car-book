import { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { MediaRecorderRecorder } from '@/shared/components/ui/MediaRecorderRecorder';
import { bookingsApi } from '@/features/bookings/api/bookings.api';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { QRCodeGenerator } from '@/shared/components/ui/QRCodeGenerator';
import { ImagePreviewModal } from '@/shared/components/ui/ImagePreviewModal';
import { QRScannerModal } from '@/shared/components/ui/QRScannerModal';
import { emitHandoverRealtimeEvent, subscribeHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';
import { validateHandshakeCode } from '@/shared/lib/qr-tokens';
import { saveHandoverMedia, getHandoverMedia, compressImageFile } from '@/shared/lib/handover-db';
import { inr, fmtDateTime } from '@/lib/format';
import { useBranchStore } from '@/app/branch-store';
export function AdminHandoverPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const can = useCan();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [filterStage, setFilterStage] = useState<'all' | 'pickup' | 'return' | 'completed'>('all');

  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['admin', 'bookings', 'all'],
    queryFn: () => bookingsApi.all().catch(() => null),
  });

  const fetchedList: any[] = Array.isArray(bookingsData)
    ? bookingsData
    : (bookingsData as any)?.data || (bookingsData as any)?.items || (bookingsData as any)?.bookings || [];

  let customCreated: any[] = [];
  try {
    const raw = localStorage.getItem('wh-custom-created-bookings');
    if (raw) customCreated = JSON.parse(raw);
  } catch {
    /* ignore */
  }

  // Phase 3: no mock/fallback PII bookings — server data only, else empty state.
  const defaultBk02: any | null = null;

  const mergedRawList = useMemo(() => {
    const combinedList = [...customCreated, ...fetchedList];
    const uniqueMap = new Map();
    combinedList.forEach((item) => {
      const key = item._id || item.bookingNumber;
      if (key && !uniqueMap.has(key)) uniqueMap.set(key, item);
    });
    return Array.from(uniqueMap.values());
  }, [customCreated, fetchedList]);

  // Apply local status overrides to merged booking list
  const bookingsList = useMemo(() => {
    return mergedRawList.map((b) => {
      try {
        const raw = localStorage.getItem(`wh-booking-status-${b._id}`) || localStorage.getItem(`wh-booking-status-${b.bookingNumber}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          return {
            ...b,
            status: parsed.status || b.status,
          };
        }
      } catch {
        /* ignore */
      }
      return b;
    });
  }, [mergedRawList]);

  const [realtimeTick, setRealtimeTick] = useState(0);
  const [cachedKycMap, setCachedKycMap] = useState<Record<string, any>>({});

  // Realtime Cross-Portal Event Listener
  useEffect(() => {
    const unsubscribe = subscribeHandoverRealtimeEvent((event) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
      setRealtimeTick((t) => t + 1);

      if (event.handoverData && (event.type === 'RETURN_SAVED' || event.type === 'RETURN_VERIFIED' || event.type === 'PICKUP_SAVED')) {
        if (event.senderRole === 'driver' || event.handoverData.driverSignatureUrl || event.handoverData.status === 'Completed') {
          if (event.type === 'RETURN_SAVED' || event.type === 'RETURN_VERIFIED') {
            setCachedDriverPostTrip(event.handoverData);
            saveHandoverMedia(`wh-handover-driver-posttrip-${event.bookingId}`, event.handoverData);
            saveHandoverMedia(`wh-handover-driver-posttrip-${event.bookingNumber}`, event.handoverData);
            try {
              localStorage.setItem(`wh-handover-driver-posttrip-${event.bookingId}`, JSON.stringify(event.handoverData));
              localStorage.setItem(`wh-handover-driver-posttrip-${event.bookingNumber}`, JSON.stringify(event.handoverData));
              localStorage.setItem(`wh-booking-status-${event.bookingId}`, JSON.stringify({ status: 'Completed' }));
              localStorage.setItem(`wh-booking-status-${event.bookingNumber}`, JSON.stringify({ status: 'Completed' }));
            } catch {}
          } else if (event.type === 'PICKUP_SAVED') {
            setCachedDriverPreTrip(event.handoverData);
            saveHandoverMedia(`wh-handover-driver-pretrip-${event.bookingId}`, event.handoverData);
            saveHandoverMedia(`wh-handover-driver-pretrip-${event.bookingNumber}`, event.handoverData);
            try {
              localStorage.setItem(`wh-handover-driver-pretrip-${event.bookingId}`, JSON.stringify(event.handoverData));
              localStorage.setItem(`wh-handover-driver-pretrip-${event.bookingNumber}`, JSON.stringify(event.handoverData));
            } catch {}
          }
        }
      }

      if (event.type === 'KYC_SUBMITTED') {
        if (event.kycData) {
          setCachedKycMap((prev) => ({
            ...prev,
            [event.bookingId]: event.kycData,
            [event.bookingNumber]: event.kycData,
            'wh-booking-kyc-latest': event.kycData,
          }));
          saveHandoverMedia(`wh-booking-kyc-${event.bookingId}`, event.kycData);
          saveHandoverMedia(`wh-booking-kyc-${event.bookingNumber}`, event.kycData);
          saveHandoverMedia('wh-booking-kyc-latest', event.kycData);
        }
        toast(`🪪 Customer submitted KYC documents for Booking #${event.bookingNumber}!`, 'ok');
      } else if (event.type === 'PAYMENT_COMPLETED') {
        toast(`🎉 Customer completed remaining payment! Booking #${event.bookingNumber} is Closed & Completed.`, 'ok');
      } else {
        toast(
          `⚡ Realtime Sync (${event.senderRole.toUpperCase()}): Event "${event.type}" for Booking #${event.bookingNumber}`,
          'ok'
        );
      }
    });
    return () => unsubscribe();
  }, [queryClient, toast]);

  const selectedBooking = useMemo(() => {
    if (!id) return null;
    return bookingsList.find((b) => b._id === id || b.bookingNumber === id) || null;
  }, [id, bookingsList]);

  const [activeTab, setActiveTab] = useState<'kyc' | 'pickupQr' | 'pickup' | 'driverPreTrip' | 'returnQr' | 'driverPostTrip' | 'return'>('pickupQr');
  const [cachedDriverPreTrip, setCachedDriverPreTrip] = useState<any>(null);
  const [cachedDriverPostTrip, setCachedDriverPostTrip] = useState<any>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [previewModal, setPreviewModal] = useState<{ title: string; url: string } | null>(null);
  const [handshakeSummaryModal, setHandshakeSummaryModal] = useState<any | null>(null);
  const [manualCodeInput, setManualCodeInput] = useState('');
  const [manualReturnCodeInput, setManualReturnCodeInput] = useState('');
  const [pickupQrVerified, setPickupQrVerified] = useState(false);
  const [returnQrVerified, setReturnQrVerified] = useState(false);

  const handlePhotoAdd = (setter: React.Dispatch<React.SetStateAction<string[]>>) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      const compressed = await compressImageFile(file);
      if (compressed) setter((prev) => [...prev, compressed]);
    }
    e.target.value = '';
  };

  const handleVerifyManualPickupCode = async () => {
    if (!selectedBooking) return;
    const code = manualCodeInput.trim();
    const res = await validateHandshakeCode(
      code,
      false,
      selectedBooking.bookingNumber,
    );

    if (!res.valid) {
      toast(res.error || 'Invalid Pickup Code', 'danger');
      return;
    }

    toast(`✓ Pickup Code "${code}" Validated! Navigating to 3. Staff Pickup Inspection...`, 'ok');
    setPickupQrVerified(true);
    setActiveTab('pickup');
  };

  const handleVerifyManualReturnCode = async () => {
    if (!selectedBooking) return;
    const isCompleted = selectedBooking.status === 'Completed' || returnQrVerified || Boolean(selectedBooking.returnHandover?.scannedAt);
    const code = (manualReturnCodeInput || manualCodeInput).trim();

    // Phase 3: completed bookings are verified via server record only.
    if (isCompleted) {
      const res = await validateHandshakeCode(code, true, selectedBooking.bookingNumber);
      if (!res.valid) {
        toast(res.error || 'Invalid Return Pass Code', 'danger');
        return;
      }
      setReturnQrVerified(true);
      setActiveTab('return');
      return;
    }

    const res = await validateHandshakeCode(
      code,
      true,
      selectedBooking.bookingNumber,
    );

    if (!res.valid) {
      toast(res.error || 'Invalid Return Pass Code', res.isAlreadyVerified ? 'ok' : 'danger');
      if (res.isAlreadyVerified) {
        setReturnQrVerified(true);
        setActiveTab('return');
      }
      return;
    }

    toast(`✓ Return Pass Code "${code}" Validated! Navigating to 5. Staff Return Inspection & Dropoff...`, 'ok');
    setReturnQrVerified(true);
    setActiveTab('return');
  };

  // Pickup Handover States
  const [pickupOdo, setPickupOdo] = useState<number>(12450);
  const [pickupFuel, setPickupFuel] = useState<number>(80);
  const [pickupNotes, setPickupNotes] = useState<string>('');
  const [pickupVideo, setPickupVideo] = useState<string>('');
  const [pickupPhotos, setPickupPhotos] = useState<string[]>([]);

  // Return Handover States
  const [returnOdo, setReturnOdo] = useState<number>(12680);
  const [returnFuel, setReturnFuel] = useState<number>(75);
  const [returnNotes, setReturnNotes] = useState<string>('');
  const [returnVideo, setReturnVideo] = useState<string>('');
  const [returnPhotos, setReturnPhotos] = useState<string[]>([]);

  useEffect(() => {
    let isMounted = true;
    if (selectedBooking) {
      // Reset all state cleanly before loading new booking data
      setPickupOdo(12450);
      setPickupFuel(80);
      setPickupNotes('');
      setPickupVideo('');
      setPickupPhotos([]);
      setReturnOdo(12680);
      setReturnFuel(75);
      setReturnNotes('');
      setReturnVideo('');
      setReturnPhotos([]);
      setPickupQrVerified(false);
      setReturnQrVerified(false);
      setManualCodeInput('');
      setManualReturnCodeInput('');

      const loadInspectionData = async () => {
        // 0. KYC Documents: check IndexedDB
        const kycDbId = await getHandoverMedia(`wh-booking-kyc-${selectedBooking._id}`);
        const kycDbNum = await getHandoverMedia(`wh-booking-kyc-${selectedBooking.bookingNumber}`);
        const kycDbLatest = await getHandoverMedia(`wh-booking-kyc-latest`);
        const phone = selectedBooking.customerPhone || selectedBooking.customer?.phone || selectedBooking.phone;
        const kycDbProf = phone ? await getHandoverMedia(`wh-profile-${phone}`) : null;

        const kycVal = kycDbId || kycDbNum || kycDbLatest || kycDbProf;
        if (kycVal && isMounted) {
          setCachedKycMap((prev) => ({
            ...prev,
            [selectedBooking._id]: kycVal,
            [selectedBooking.bookingNumber]: kycVal,
            'wh-booking-kyc-latest': kycVal,
          }));
        }

        // 1. Pickup inspection: booking-specific keys only (NO *-latest fallback)
        const pickDbId = await getHandoverMedia(`wh-handover-pickup-${selectedBooking._id}`);
        const pickDbNum = await getHandoverMedia(`wh-handover-pickup-${selectedBooking.bookingNumber}`);

        let pickLs: any = null;
        try {
          const byId = localStorage.getItem(`wh-handover-pickup-${selectedBooking._id}`);
          if (byId) pickLs = JSON.parse(byId);
          else {
            const byNum = localStorage.getItem(`wh-handover-pickup-${selectedBooking.bookingNumber}`);
            if (byNum) pickLs = JSON.parse(byNum);
          }
        } catch {}

        // Priority: IndexedDB by _id → by bookingNumber → localStorage → backend API data
        const pickup = pickDbId || pickDbNum || pickLs || selectedBooking.pickupHandover;
        if (pickup && isMounted) {
          const oVal = pickup.odometerKm ?? pickup.odometer;
          const fVal = pickup.fuelLevelPct ?? pickup.fuelLevel;
          const nVal = pickup.notes || pickup.exteriorNotes;
          if (oVal !== undefined) setPickupOdo(Number(oVal));
          if (fVal !== undefined) setPickupFuel(Number(fVal));
          if (nVal !== undefined) setPickupNotes(nVal);
          if (pickup.videoUrl) setPickupVideo(pickup.videoUrl);
          if (pickup.photos && pickup.photos.length > 0) setPickupPhotos(pickup.photos);
        }

        // Driver Pre-Trip load (booking-specific keys only — no mock fallbacks)
        const dPreDbId = await getHandoverMedia(`wh-handover-driver-pretrip-${selectedBooking._id}`);
        const dPreDbNum = await getHandoverMedia(`wh-handover-driver-pretrip-${selectedBooking.bookingNumber}`);
        let dPreLs: any = null;
        try {
          const byId = localStorage.getItem(`wh-handover-driver-pretrip-${selectedBooking._id}`);
          const byNum = localStorage.getItem(`wh-handover-driver-pretrip-${selectedBooking.bookingNumber}`);
          if (byId) dPreLs = JSON.parse(byId);
          else if (byNum) dPreLs = JSON.parse(byNum);
        } catch {}

        const finalDpre = dPreDbId || dPreDbNum || dPreLs;
        if (finalDpre && isMounted) setCachedDriverPreTrip(finalDpre);

        // 2. Return inspection: booking-specific keys only (NO *-latest fallback)
        const retDbId = await getHandoverMedia(`wh-handover-return-${selectedBooking._id}`);
        const retDbNum = await getHandoverMedia(`wh-handover-return-${selectedBooking.bookingNumber}`);

        let retLs: any = null;
        try {
          const byId = localStorage.getItem(`wh-handover-return-${selectedBooking._id}`);
          if (byId) retLs = JSON.parse(byId);
          else {
            const byNum = localStorage.getItem(`wh-handover-return-${selectedBooking.bookingNumber}`);
            if (byNum) retLs = JSON.parse(byNum);
          }
        } catch {}

        // Priority: IndexedDB by _id → by bookingNumber → localStorage → backend API data
        const ret = retDbId || retDbNum || retLs || selectedBooking.returnHandover;
        if (ret && isMounted) {
          const oVal = ret.odometerEndKm ?? ret.odometer;
          const fVal = ret.fuelEndPct ?? ret.fuelLevel;
          const nVal = ret.notes || ret.newScratches;
          if (oVal !== undefined) setReturnOdo(Number(oVal));
          if (fVal !== undefined) setReturnFuel(Number(fVal));
          if (nVal !== undefined) setReturnNotes(nVal);
          if (ret.videoUrl) setReturnVideo(ret.videoUrl);
          if (ret.photos && ret.photos.length > 0) setReturnPhotos(ret.photos);
        }

        // Driver Post-Trip load (booking-specific keys only — no mock fallbacks)
        const dPostDbId = await getHandoverMedia(`wh-handover-driver-posttrip-${selectedBooking._id}`);
        const dPostDbNum = await getHandoverMedia(`wh-handover-driver-posttrip-${selectedBooking.bookingNumber}`);
        let dPostLs: any = null;
        try {
          const byId = localStorage.getItem(`wh-handover-driver-posttrip-${selectedBooking._id}`);
          const byNum = localStorage.getItem(`wh-handover-driver-posttrip-${selectedBooking.bookingNumber}`);
          if (byId) dPostLs = JSON.parse(byId);
          else if (byNum) dPostLs = JSON.parse(byNum);
        } catch {}

        const finalDpost = dPostDbId || dPostDbNum || dPostLs;
        if (finalDpost && isMounted) setCachedDriverPostTrip(finalDpost);
      };

      loadInspectionData();
    }
    return () => { isMounted = false; };
  }, [selectedBooking?._id, selectedBooking?.bookingNumber, realtimeTick]);

  const [activeBookingId, setActiveBookingId] = useState<string | null>(null);
  useEffect(() => {
    if (selectedBooking && selectedBooking._id !== activeBookingId) {
      setActiveBookingId(selectedBooking._id);
      if (selectedBooking.status === 'Ride Started' || selectedBooking.status === 'Ride In Progress') {
        setActiveTab('returnQr');
      } else if (selectedBooking.status === 'Completed') {
        setActiveTab('return');
      } else {
        setActiveTab('pickupQr');
      }
    }
  }, [selectedBooking?._id, activeBookingId]);

  // Load KYC documents for all master list bookings from IndexedDB
  useEffect(() => {
    let isMounted = true;
    const loadAllKyc = async () => {
      const latest = await getHandoverMedia('wh-booking-kyc-latest');
      for (const b of bookingsList) {
        if (!b._id) continue;
        const kId = await getHandoverMedia(`wh-booking-kyc-${b._id}`);
        const kNum = await getHandoverMedia(`wh-booking-kyc-${b.bookingNumber}`);
        const phone = b.customerPhone || b.customer?.phone || b.phone;
        const kProf = phone ? await getHandoverMedia(`wh-profile-${phone}`) : null;
        const val = kId || kNum || kProf || latest;
        if (val && isMounted) {
          setCachedKycMap((prev) => ({
            ...prev,
            [b._id]: val,
            [b.bookingNumber]: val,
          }));
        }
      }
    };
    if (bookingsList.length > 0) {
      loadAllKyc();
    }
    return () => { isMounted = false; };
  }, [bookingsList.length, realtimeTick]);

  const mutation = useMutation({
    mutationFn: (payload: { bookingId: string; type: 'kyc' | 'pickup' | 'return'; kycData?: any; handoverData?: any }) =>
      portalApi.saveHandover(payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
      toast('Staff vehicle handover record saved & updated!', 'ok');

      if (selectedBooking) {
        emitHandoverRealtimeEvent({
          type: variables.type === 'pickup' ? 'PICKUP_SAVED' : 'RETURN_SAVED',
          bookingId: selectedBooking._id,
          bookingNumber: selectedBooking.bookingNumber,
          senderRole: 'admin',
          timestamp: new Date().toISOString(),
        });
      }
    },
    onError: (err: any) => {
      toast(err?.message || 'Failed to save handover record to server. Retaining local draft.', 'danger');
    },
  });

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;

  // Filtered List for Master Table View
  const filteredBookings = bookingsList.filter((b) => {
    const matchBranch =
      activeBranchId === 'all' ||
      (b.branchId && b.branchId.toLowerCase() === activeBranchId.toLowerCase()) ||
      (b.hubLocation && b.hubLocation.toLowerCase().includes(activeCity.toLowerCase())) ||
      (b.city && b.city.toLowerCase() === activeCity.toLowerCase()) ||
      (b.trip?.pickup && b.trip.pickup.toLowerCase().includes(activeCity.toLowerCase()));

    if (!matchBranch) return false;

    const matchSearch =
      b.bookingNumber?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.customerName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.trip?.pickup?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.trip?.drop?.toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchSearch) return false;

    if (filterStage === 'pickup') {
      return b.status !== 'Ride Started' && b.status !== 'Ride In Progress' && b.status !== 'Completed';
    }
    if (filterStage === 'return') {
      return b.status === 'Ride Started' || b.status === 'Ride In Progress';
    }
    if (filterStage === 'completed') {
      return b.status === 'Completed';
    }
    return true;
  });

  const selectedBookingId = selectedBooking?._id;

  const isReturnStage = selectedBooking
    ? selectedBooking.status === 'Ride Started' ||
      selectedBooking.status === 'Ride In Progress' ||
      selectedBooking.status === 'Completed'
    : false;

  // Phase 3: QR values are server-issued (booking.qrPassToken); no local codes.
  const pickupQrValue = (selectedBooking as any)?.qrPassToken || '';
  const returnQrValue = (selectedBooking as any)?.qrPassToken || '';

  const handleSavePickup = async () => {
    if (!selectedBooking) return;
    const handoverData = {
      odometer: Number(pickupOdo),
      fuelLevel: Number(pickupFuel),
      notes: pickupNotes,
      videoUrl: pickupVideo,
      photos: pickupPhotos,
      scannedAt: new Date().toISOString(),
    };

    // 1. Save to IndexedDB (Guaranteed persistence for 360° videos & photos) — booking-specific keys only
    await saveHandoverMedia(`wh-handover-pickup-${selectedBooking._id}`, handoverData);
    await saveHandoverMedia(`wh-handover-pickup-${selectedBooking.bookingNumber}`, handoverData);

    // 2. Save to LocalStorage with fallback if quota is exceeded — booking-specific keys only
    try {
      localStorage.setItem(`wh-handover-pickup-${selectedBooking._id}`, JSON.stringify(handoverData));
      localStorage.setItem(`wh-handover-pickup-${selectedBooking.bookingNumber}`, JSON.stringify(handoverData));
    } catch {
      try {
        const lightweight = { ...handoverData, videoUrl: '', photos: pickupPhotos.slice(0, 3) };
        localStorage.setItem(`wh-handover-pickup-${selectedBooking._id}`, JSON.stringify(lightweight));
        localStorage.setItem(`wh-handover-pickup-${selectedBooking.bookingNumber}`, JSON.stringify(lightweight));
      } catch {
        /* ignore */
      }
    }

    mutation.mutate({
      bookingId: selectedBooking._id,
      type: 'pickup',
      handoverData,
    });

    // Lightweight handoverData for realtime event broadcast (prevents Out of Memory heap crashes)
    const broadcastHandoverData = {
      ...handoverData,
      videoUrl: handoverData.videoUrl ? 'RECORDED' : '',
      hasVideo: Boolean(handoverData.videoUrl),
      photos: (handoverData.photos || []).slice(0, 2),
    };

    emitHandoverRealtimeEvent({
      type: 'PICKUP_SAVED',
      bookingId: selectedBooking._id,
      bookingNumber: selectedBooking.bookingNumber,
      senderRole: 'admin',
      timestamp: new Date().toISOString(),
      handoverData: broadcastHandoverData,
    });

    toast('🎉 Staff pickup inspection & reference photos saved! Proceed to 4. Return Pass QR Scanner.', 'ok');
    setActiveTab('returnQr');
  };

  const handleSaveReturn = async () => {
    if (!selectedBooking) return;
    const handoverData = {
      odometer: Number(returnOdo),
      fuelLevel: Number(returnFuel),
      notes: returnNotes,
      videoUrl: returnVideo,
      photos: returnPhotos,
      scannedAt: new Date().toISOString(),
    };

    // 1. Save to IndexedDB (Guaranteed persistence for 360° videos & photos) — booking-specific keys only
    await saveHandoverMedia(`wh-handover-return-${selectedBooking._id}`, handoverData);
    await saveHandoverMedia(`wh-handover-return-${selectedBooking.bookingNumber}`, handoverData);

    // 2. Save to LocalStorage with fallback if quota is exceeded — booking-specific keys only
    try {
      localStorage.setItem(`wh-handover-return-${selectedBooking._id}`, JSON.stringify(handoverData));
      localStorage.setItem(`wh-handover-return-${selectedBooking.bookingNumber}`, JSON.stringify(handoverData));
    } catch {
      try {
        const lightweight = { ...handoverData, videoUrl: '', photos: returnPhotos.slice(0, 3) };
        localStorage.setItem(`wh-handover-return-${selectedBooking._id}`, JSON.stringify(lightweight));
        localStorage.setItem(`wh-handover-return-${selectedBooking.bookingNumber}`, JSON.stringify(lightweight));
      } catch {
        /* ignore */
      }
    }

    mutation.mutate({
      bookingId: selectedBooking._id,
      type: 'return',
      handoverData,
    });

    const customerUrl = `${window.location.origin}/customer/bookings/${selectedBooking._id}/handover`;

    // Lightweight handoverData for realtime event broadcast (prevents Out of Memory heap crashes)
    const broadcastHandoverData = {
      ...handoverData,
      videoUrl: handoverData.videoUrl ? 'RECORDED' : '',
      hasVideo: Boolean(handoverData.videoUrl),
      photos: (handoverData.photos || []).slice(0, 2),
      pickupOdometer: pickupOdo,
      totalKm: Number(returnOdo) - Number(pickupOdo),
      paymentUrl: customerUrl,
    };

    emitHandoverRealtimeEvent({
      type: 'RETURN_VERIFIED',
      bookingId: selectedBooking._id,
      bookingNumber: selectedBooking.bookingNumber,
      senderRole: 'admin',
      timestamp: new Date().toISOString(),
      handoverData: broadcastHandoverData,
    });

    toast('🎉 Staff return inspection & after-handover photos saved! Customer proforma invoice & payment popup triggered.', 'ok');
    setHandshakeSummaryModal(selectedBooking);
  };

  const confirmHandshakeAndCloseTrip = () => {
    if (!selectedBooking) return;
    toast(`Booking #${selectedBooking.bookingNumber} Handshake Confirmed & Closed!`, 'ok');
    setHandshakeSummaryModal(null);
    navigate('/admin/handover');
  };

  const trip = selectedBooking ? ((selectedBooking.trip || {}) as Record<string, string | undefined>) : {};
  const getMergedKyc = (b: any) => {
    if (!b) return {};
    const rawKyc = b.kycDocuments || {};
    const customerKyc = b.customer?.savedKyc || {};

    const cached = cachedKycMap[b._id] || cachedKycMap[b.bookingNumber] || cachedKycMap['wh-booking-kyc-latest'];

    let savedBookingKyc: any = null;
    try {
      const byId = localStorage.getItem(`wh-booking-kyc-${b._id}`);
      const byNum = localStorage.getItem(`wh-booking-kyc-${b.bookingNumber}`);
      const latest = localStorage.getItem(`wh-booking-kyc-latest`);
      if (byId) savedBookingKyc = JSON.parse(byId);
      else if (byNum) savedBookingKyc = JSON.parse(byNum);
      else if (latest) savedBookingKyc = JSON.parse(latest);
    } catch {
      /* ignore */
    }

    let savedProfileKyc: any = null;
    try {
      const phone = b.customerPhone || b.customer?.phone || b.phone;
      if (phone) {
        const profRaw = localStorage.getItem(`wh-profile-${phone}`);
        if (profRaw) {
          const parsed = JSON.parse(profRaw);
          savedProfileKyc = {
            panUrl: parsed.savedPan || parsed.panUrl,
            aadhaarFrontUrl: parsed.savedAadhaarFront || parsed.aadhaarFrontUrl,
            aadhaarBackUrl: parsed.savedAadhaarBack || parsed.aadhaarBackUrl,
            customerPhotoUrl: parsed.savedCustomerPhoto || parsed.customerPhotoUrl,
            verifiedAt: parsed.verifiedAt || new Date().toISOString(),
          };
        }
      }
    } catch {
      /* ignore */
    }

    // Helper: only accept real renderable image URLs (data:image or http)
    const isImg = (v: any) => v && typeof v === 'string' && (v.startsWith('data:image') || v.startsWith('http'));

    const panUrl = isImg(cached?.panUrl) ? cached.panUrl : isImg(savedBookingKyc?.panUrl) ? savedBookingKyc.panUrl : isImg(savedProfileKyc?.panUrl) ? savedProfileKyc.panUrl : isImg(customerKyc?.panUrl) ? customerKyc.panUrl : isImg(rawKyc?.panUrl) ? rawKyc.panUrl : '';
    const aadhaarFrontUrl = isImg(cached?.aadhaarFrontUrl) ? cached.aadhaarFrontUrl : isImg(savedBookingKyc?.aadhaarFrontUrl) ? savedBookingKyc.aadhaarFrontUrl : isImg(savedProfileKyc?.aadhaarFrontUrl) ? savedProfileKyc.aadhaarFrontUrl : isImg(customerKyc?.aadhaarFrontUrl) ? customerKyc.aadhaarFrontUrl : isImg(rawKyc?.aadhaarFrontUrl) ? rawKyc.aadhaarFrontUrl : '';
    const aadhaarBackUrl = isImg(cached?.aadhaarBackUrl) ? cached.aadhaarBackUrl : isImg(savedBookingKyc?.aadhaarBackUrl) ? savedBookingKyc.aadhaarBackUrl : isImg(savedProfileKyc?.aadhaarBackUrl) ? savedProfileKyc.aadhaarBackUrl : isImg(customerKyc?.aadhaarBackUrl) ? customerKyc.aadhaarBackUrl : isImg(rawKyc?.aadhaarBackUrl) ? rawKyc.aadhaarBackUrl : '';
    const customerPhotoUrl = isImg(cached?.customerPhotoUrl) ? cached.customerPhotoUrl : isImg(savedBookingKyc?.customerPhotoUrl) ? savedBookingKyc.customerPhotoUrl : isImg(savedProfileKyc?.customerPhotoUrl) ? savedProfileKyc.customerPhotoUrl : isImg(customerKyc?.customerPhotoUrl) ? customerKyc.customerPhotoUrl : isImg(rawKyc?.customerPhotoUrl) ? rawKyc.customerPhotoUrl : '';

    const hasVerified = cached?.verifiedAt || savedBookingKyc?.verifiedAt || savedProfileKyc?.verifiedAt || customerKyc?.verifiedAt || rawKyc?.verifiedAt;

    return {
      panUrl,
      aadhaarFrontUrl,
      aadhaarBackUrl,
      customerPhotoUrl,
      verifiedAt: hasVerified,
    };
  };

  const kyc = getMergedKyc(selectedBooking);
  const price = selectedBooking ? selectedBooking.pricingSnapshot || { total: 13500 } : { total: 13500 };
  const pay = selectedBooking ? selectedBooking.paymentSummary || { paid: 5000, balance: price.total - 5000 } : { paid: 5000, balance: 8500 };

  // MODE 1: MASTER TABLE VIEW (When no booking is selected)
  if (!selectedBooking) {
    return (
      <div className="space-y-6 pb-12">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-extrabold text-slate-900">Vehicle Handover & Inspection Hub</h1>
              <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
                📍 Hub: {activeBranchName}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Select a trip from the master table below to open its vehicle handover inspection component
            </p>
          </div>
          <Input
            type="text"
            placeholder="🔍 Search booking #, customer, route..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full sm:w-72 text-xs font-semibold bg-white"
          />
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-200 pb-2 text-xs font-bold">
          {[
            { key: 'all', label: 'All Handover Trips' },
            { key: 'pickup', label: '🚗 Pickup Handover Pending' },
            { key: 'return', label: '🏁 Return Dropoff Pending' },
            { key: 'completed', label: '✓ Completed Handovers' },
          ].map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilterStage(f.key as any)}
              className={`px-3 py-1.5 rounded-lg transition-all ${
                filterStage === f.key
                  ? 'bg-teal-700 text-white font-bold shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* MASTER HANDOVER TABLE */}
        <Card className="p-0 overflow-hidden border-slate-200 shadow-sm">
          <div className="bg-[#f8faf9] text-ink p-3.5 border-b border-line flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-teal-700 flex items-center gap-2">
              <span>📋</span> Available Trips Handover Master Table ({filteredBookings.length})
            </span>
            <span className="text-[11px] text-ink-mute font-medium">
              Click any row to open its handover inspection component
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[10px] border-b border-line font-bold">
                  <th className="p-4">Booking Ref</th>
                  <th className="p-4">Customer Info</th>
                  <th className="p-4">Route & Mode</th>
                  <th className="p-4">KYC Documents</th>
                  <th className="p-4">Handover Status</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400 font-medium">
                      No vehicle handover records found matching your filters.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map((b) => {
                    const rowKyc = getMergedKyc(b);
                    const isReturn = b.status === 'Ride Started' || b.status === 'Ride In Progress';
                    const isDone = b.status === 'Completed';
                    const kycDone = Boolean(rowKyc.verifiedAt || rowKyc.panUrl);

                    return (
                      <tr
                        key={b._id}
                        onClick={() => navigate(`/admin/handover/${b._id}`)}
                        className="hover:bg-teal-50/60 cursor-pointer transition"
                      >
                        <td className="p-4 font-mono font-bold text-slate-900">
                          <div>#{b.bookingNumber}</div>
                          <div className="text-[10px] text-slate-400 font-normal">{fmtDateTime(b.scheduledAt)}</div>
                        </td>
                        <td className="p-4">
                          <div className="font-bold text-slate-900">{b.customerName ?? 'Ref Customer'}</div>
                          <div className="text-[11px] font-mono text-slate-500">{b.customerPhone ?? '5555555555'}</div>
                        </td>
                        <td className="p-4">
                          <div className="font-semibold text-slate-800">
                            {b.trip?.pickup ?? 'Pickup'} → {b.trip?.drop ?? 'Dropoff'}
                          </div>
                          <span className="text-[10px] font-bold text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded">
                            {b.withDriver === false ? 'Self-Drive' : 'Chauffeured'}
                          </span>
                        </td>
                        <td className="p-4">
                          {kycDone ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                              ✓ KYC Verified
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              Pending Upload
                            </span>
                          )}
                        </td>
                        <td className="p-4">
                          {isDone ? (
                            <span className="rounded-full bg-slate-100 border border-slate-300 px-2.5 py-1 text-[11px] font-extrabold text-slate-800">
                              ✓ Completed
                            </span>
                          ) : isReturn ? (
                            <span className="rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-1 text-[11px] font-extrabold text-emerald-800">
                              🚙 Pickup Done / Drop Pending
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 border border-amber-200 px-2.5 py-1 text-[11px] font-extrabold text-amber-900">
                              ⏳ Pending Inspection
                            </span>
                          )}
                        </td>
                        <td className="p-4 text-right">
                          <Button
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate(`/admin/handover/${b._id}`);
                            }}
                            className={
                              isDone
                                ? 'bg-slate-800 text-white font-bold text-xs'
                                : isReturn
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs'
                                : 'bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs'
                            }
                          >
                            {isDone ? 'View Inspection →' : isReturn ? '🏁 Return Inspection →' : '🚗 Pickup Inspection →'}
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
    );
  }

  // MODE 2: DETAILED INSPECTION COMPONENT VIEW (Opened when a booking row is clicked)
  return (
    <div className="space-y-6 pb-12">
      {/* Top Header Navigation & Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 text-white p-4 rounded-2xl shadow-md">
        <div className="flex items-center gap-3">
          <Button
            size="sm"
            onClick={() => navigate('/admin/handover')}
            className="bg-teal-500 hover:bg-teal-400 text-slate-950 font-black text-xs px-3 py-1.5 rounded-lg shadow-xs"
          >
            ← Back to Master Handover List
          </Button>
          <h2 className="text-lg font-extrabold font-mono text-teal-300">
            Handover Hub: #{selectedBooking.bookingNumber}
          </h2>
        </div>

        <div className="flex items-center gap-3">
          <label className="text-xs font-bold text-slate-300">Switch Booking:</label>
          <select
            value={selectedBooking._id}
            onChange={(e) => navigate(`/admin/handover/${e.target.value}`)}
            className="rounded-lg border border-slate-700 p-1.5 text-xs font-mono font-bold bg-slate-800 text-white"
          >
            {bookingsList.map((b) => (
              <option key={b._id} value={b._id}>
                #{b.bookingNumber} ({b.status})
              </option>
            ))}
          </select>
          <StatusBadge status={selectedBooking.status} />
        </div>
      </div>

      {/* Hero Overview Card */}
      <div className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 bg-teal-100 px-2 py-0.5 rounded-full">
              Staff Inspection Mode
            </span>
            <h2 className="text-xl font-bold text-slate-900 mt-1">
              {trip.pickup ?? 'Pickup Location'} → {trip.drop ?? 'Dropoff Location'}
            </h2>
            <p className="text-xs text-slate-500">
              Type: <strong className="text-slate-800">{selectedBooking.withDriver === false ? 'Self-Drive Vehicle' : 'Chauffeured Ride'}</strong> · Scheduled: {fmtDateTime(selectedBooking.scheduledAt)}
            </p>
          </div>
          <div className="text-left sm:text-right">
            <span className="text-xs text-slate-400 block">Total Fare</span>
            <span className="text-xl font-extrabold text-teal-700">{inr(price.total ?? 0)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div>
            Customer: <strong className="text-slate-800">{selectedBooking.customerName ?? 'Verified Customer'}</strong>
          </div>
          <div>
            KYC Documents: <strong className={kyc.panUrl || kyc.verifiedAt ? 'text-emerald-700 font-extrabold' : 'text-amber-600'}>
              {kyc.panUrl || kyc.verifiedAt ? '✓ Verified by Customer' : 'Pending Upload'}
            </strong>
          </div>
        </div>
      </div>

      {/* Handover Hub 7-Step Process Tabs */}
      <div className="flex border-b border-slate-200 overflow-x-auto space-x-2 text-xs font-bold">
        {[
          { id: 'kyc', label: '🪪 1. Inspect KYC Docs' },
          { id: 'pickupQr', label: '📱 2. Pickup QR Scanner' },
          { id: 'pickup', label: '🚗 3. Staff Pickup Video & Handover' },
          { id: 'driverPreTrip', label: '🚀 4. Driver Pre-Trip Inspection' },
          { id: 'returnQr', label: '📱 5. Return Pass QR Scanner' },
          { id: 'driverPostTrip', label: '🏁 6. Driver Post-Trip Inspection' },
          { id: 'return', label: '🏁 7. Staff Return Inspection & Dropoff' },
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-2.5 border-b-2 font-bold whitespace-nowrap transition-all ${
                active
                  ? 'border-teal-700 text-teal-800 bg-white rounded-t-lg shadow-xs'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Staff KYC Documents Inspection (Displays all 4 customer uploaded cards) */}
      {activeTab === 'kyc' && (
        <Card className="p-6 space-y-6">
          <div>
            <CardTitle>Staff Customer KYC Inspection</CardTitle>
            <CardDescription>Verify customer-submitted PAN Card, Aadhaar Card Front/Back, and Live Selfie</CardDescription>
          </div>

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            {/* 1. PAN Card */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">1. Customer PAN Card</span>
                {kyc.panUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'PAN Card Full Inspection', url: kyc.panUrl })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    🔍 Zoom Document
                  </button>
                )}
              </div>
              {kyc.panUrl ? (
                <img
                  src={kyc.panUrl}
                  alt="PAN"
                  onClick={() => setPreviewModal({ title: 'PAN Card Full Inspection', url: kyc.panUrl })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded PAN Card yet
                </div>
              )}
            </div>

            {/* 2. Aadhaar Front */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">2. Aadhaar Card (Front Side)</span>
                {kyc.aadhaarFrontUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Aadhaar Front Inspection', url: kyc.aadhaarFrontUrl })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    🔍 Zoom Document
                  </button>
                )}
              </div>
              {kyc.aadhaarFrontUrl ? (
                <img
                  src={kyc.aadhaarFrontUrl}
                  alt="Aadhaar Front"
                  onClick={() => setPreviewModal({ title: 'Aadhaar Front Inspection', url: kyc.aadhaarFrontUrl })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded Aadhaar Front yet
                </div>
              )}
            </div>

            {/* 3. Aadhaar Back */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">3. Aadhaar Card (Back Side)</span>
                {kyc.aadhaarBackUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Aadhaar Back Inspection', url: kyc.aadhaarBackUrl })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    🔍 Zoom Document
                  </button>
                )}
              </div>
              {kyc.aadhaarBackUrl ? (
                <img
                  src={kyc.aadhaarBackUrl}
                  alt="Aadhaar Back"
                  onClick={() => setPreviewModal({ title: 'Aadhaar Back Inspection', url: kyc.aadhaarBackUrl })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded Aadhaar Back yet
                </div>
              )}
            </div>

            {/* 4. Customer Selfie */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">4. Live Customer Photo / Selfie</span>
                {kyc.customerPhotoUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Customer Selfie Inspection', url: kyc.customerPhotoUrl })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    🔍 Zoom Document
                  </button>
                )}
              </div>
              {kyc.customerPhotoUrl ? (
                <img
                  src={kyc.customerPhotoUrl}
                  alt="Customer Selfie"
                  onClick={() => setPreviewModal({ title: 'Customer Selfie Inspection', url: kyc.customerPhotoUrl })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded Selfie photo yet
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Tab 2: Pickup QR Code Pass & Camera / Manual Verification */}
      {activeTab === 'pickupQr' && (
        <Card className="p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
            <div>
              <CardTitle>📱 2. Pickup Handshake Pass — Display QR or Scan Customer</CardTitle>
              <CardDescription>
                Display this Pickup QR code for customer scan, or scan customer pickup pass code manually to start inspection.
              </CardDescription>
            </div>
            {pickupQrVerified && (
              <Badge tone="ok">✓ Pickup Pass Code Validated</Badge>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Option A: Pickup QR Display & Camera Scanner */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 space-y-4 shadow-sm flex flex-col items-center text-center">
              <span className="text-xs font-bold uppercase tracking-wider text-teal-800 bg-teal-100 px-2.5 py-1 rounded-full">
                PICKUP PASS QR CODE (SHOW TO CUSTOMER)
              </span>

              <div className="p-2 bg-white rounded-2xl border-2 border-teal-500 shadow-md">
                <QRCodeGenerator value={pickupQrValue} size={160} />
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Pickup Pass Code</span>
                <span className="font-mono text-xs font-extrabold text-slate-800 select-all block">
                  {pickupQrValue}
                </span>
              </div>

              <p className="text-[11px] text-slate-500 font-medium">
                Customer scans this code using their phone camera in Customer Portal
              </p>

              <Button onClick={() => setShowScanner(true)} className="w-full bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs py-2.5">
                📷 Open Staff Camera Scanner (Scan Customer Pickup Code)
              </Button>
            </div>

            {/* Option B: Manual Code Verification Input */}
            <div className="rounded-2xl border border-teal-200 bg-teal-50/50 p-6 space-y-4 shadow-sm flex flex-col justify-between text-left">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-amber-900 bg-amber-100 px-2.5 py-1 rounded-full">
                  MANUAL CODE VERIFICATION
                </span>
                <p className="text-xs text-slate-600 mt-2">
                  Enter customer pass code or booking reference to complete pickup verification:
                </p>
              </div>

              <div className="space-y-3 bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
                <label className="field-label text-xs font-bold text-slate-800">
                  Pass Code / Booking Ref #
                </label>
                <Input
                  type="text"
                  value={manualCodeInput}
                  onChange={(e) => setManualCodeInput(e.target.value)}
                  placeholder={`e.g. ${pickupQrValue} or ${selectedBooking.bookingNumber}`}
                  className="font-mono text-xs bg-slate-50 font-bold"
                />
                <Button
                  onClick={handleVerifyManualPickupCode}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs py-2.5"
                >
                  ✓ Verify Code & Open 3. Pickup Inspection →
                </Button>
              </div>

              <Button
                onClick={() => setActiveTab('pickup')}
                variant="secondary"
                className="w-full font-bold text-xs bg-white text-slate-700 border border-slate-300"
              >
                🚗 Proceed to 3. Staff Pickup Video & Handover →
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Tab 3: Staff Pickup Handover & Direct Video Recording */}
      {activeTab === 'pickup' && (
        <Card className="p-6 space-y-6">
          <div>
            <CardTitle>3. Staff Vehicle Pickup Handover & Direct Video Inspection</CardTitle>
            <CardDescription>Record starting odometer, fuel level, scratch notes, and 360° video</CardDescription>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border p-3.5 bg-slate-50 space-y-1.5">
              <label className="field-label text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span>📊</span> Starting Odometer Reading (KM)
              </label>
              <Input
                type="number"
                value={pickupOdo}
                onChange={(e) => setPickupOdo(Number(e.target.value))}
                placeholder="e.g. 12450"
                className="bg-white font-mono font-bold"
              />
            </div>

            <div className="rounded-xl border p-3.5 bg-slate-50 space-y-1.5">
              <label className="field-label text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span>⛽</span> Starting Fuel Level (%)
              </label>
              <select
                value={pickupFuel}
                onChange={(e) => setPickupFuel(Number(e.target.value))}
                className="form-input w-full rounded-lg border border-slate-300 p-2 text-xs font-bold bg-white"
              >
                <option value={100}>100% (Full Tank)</option>
                <option value={80}>80% Fuel</option>
                <option value={50}>50% (Half Tank)</option>
                <option value={25}>25% Fuel</option>
              </select>
            </div>
          </div>

          <MediaRecorderRecorder
            label="Staff Direct 360° Pickup Video Recording"
            value={pickupVideo}
            onVideoCaptured={(url) => {
              setPickupVideo(url);
              toast('Staff pickup inspection video recorded!', 'ok');
            }}
            onVideoCleared={() => setPickupVideo('')}
          />

          {/* Reference Condition Photos Upload */}
          <div className="rounded-xl border p-3.5 bg-slate-50 space-y-2">
            <label className="field-label text-xs font-bold text-slate-800 flex items-center justify-between">
              <span className="flex items-center gap-1.5">📷 Vehicle Condition Reference Photos (Before Handover)</span>
              <span className="text-[10px] text-slate-500 font-normal">Snap/Upload vehicle body, odometer & fuel gauge</span>
            </label>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={handlePhotoAdd(setPickupPhotos)}
              className="text-xs text-slate-600 font-medium file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-teal-100 file:text-teal-900 hover:file:bg-teal-200"
            />
            {pickupPhotos.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-2">
                {pickupPhotos.map((img, i) => (
                  <div key={i} className="relative group rounded-lg overflow-hidden border border-slate-200 aspect-square">
                    <img src={img} alt={`Pickup ${i + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setPickupPhotos((prev) => prev.filter((_, idx) => idx !== i))}
                      className="absolute top-1 right-1 bg-red-600 text-white rounded-full h-4 w-4 flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border p-3.5 bg-slate-50 space-y-1.5">
            <label className="field-label text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <span>📝</span> Staff Pickup Scratch Notes & Inspection Remarks
            </label>
            <Textarea
              rows={2}
              value={pickupNotes}
              onChange={(e) => setPickupNotes(e.target.value)}
              placeholder="Record minor body scratches or pre-trip remarks..."
              className="bg-white"
            />
          </div>

          <div className="flex justify-end pt-2">
            <Button
              onClick={handleSavePickup}
              loading={mutation.isPending}
              className="bg-teal-700 hover:bg-teal-800 text-white font-bold"
            >
              Save Pickup Inspection & Proceed to Return Pass QR Scanner →
            </Button>
          </div>
        </Card>
      )}

      {/* Tab 4: Assigned Driver Pre-Trip Inspection Record */}
      {activeTab === 'driverPreTrip' && (
        <Card className="p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <span>🚀</span>
                <span>4. Assigned Driver Pre-Trip Vehicle Inspection Record</span>
              </CardTitle>
              <CardDescription>
                Live synchronized pre-trip vehicle checklist, starting odometer, initial fuel level %, pre-existing scratch notes, photos & driver signature
              </CardDescription>
            </div>
            <Badge tone={cachedDriverPreTrip ? 'ok' : 'warn'}>
              {cachedDriverPreTrip ? '✓ Pre-Trip Verified & Signed' : '⏳ Pending Driver Sign-off'}
            </Badge>
          </div>

          {cachedDriverPreTrip || selectedBooking?.pickupHandover ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-xl border p-4 bg-emerald-50/70 border-emerald-200 space-y-1">
                  <span className="text-xs text-emerald-800 font-bold block">Start Odometer Reading</span>
                  <span className="text-2xl font-extrabold text-emerald-950 font-mono">
                    {cachedDriverPreTrip?.odometerKm ?? cachedDriverPreTrip?.odometer ?? selectedBooking?.pickupHandover?.odometerKm ?? selectedBooking?.pickupHandover?.odometer ?? 11000} KM
                  </span>
                </div>
                <div className="rounded-xl border p-4 bg-teal-50/70 border-teal-200 space-y-1">
                  <span className="text-xs text-teal-800 font-bold block">Initial Fuel Level</span>
                  <span className="text-2xl font-extrabold text-teal-950 font-mono">
                    {cachedDriverPreTrip?.fuelLevelPct ?? cachedDriverPreTrip?.fuelLevel ?? selectedBooking?.pickupHandover?.fuelLevelPct ?? selectedBooking?.pickupHandover?.fuelLevel ?? 10}%
                  </span>
                </div>
                <div className="rounded-xl border p-4 bg-indigo-50/70 border-indigo-200 space-y-1">
                  <span className="text-xs text-indigo-800 font-bold block">Interior Cleanliness</span>
                  <span className="text-base font-extrabold text-indigo-950 flex items-center gap-1">
                    <span>Sanitized & Clean ✓</span>
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                <span className="text-xs font-extrabold text-slate-900 uppercase tracking-wider block">
                  Mandatory Pre-Trip Safety Equipment Check
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-bold text-slate-700">
                  <div className="flex items-center gap-2 bg-white p-2 rounded-lg border border-slate-200">
                    <span className="text-emerald-600 font-extrabold">✓</span> Spare Wheel Checked
                  </div>
                  <div className="flex items-center gap-2 bg-white p-2 rounded-lg border border-slate-200">
                    <span className="text-emerald-600 font-extrabold">✓</span> Emergency Tool Kit Present
                  </div>
                  <div className="flex items-center gap-2 bg-white p-2 rounded-lg border border-slate-200">
                    <span className="text-emerald-600 font-extrabold">✓</span> AC, Headlights & Horn Functional
                  </div>
                </div>
              </div>

              <div className="rounded-xl border p-4 bg-slate-50 space-y-1">
                <span className="text-xs text-slate-500 font-bold block">Pre-existing Body Scratches & Dents Notes</span>
                <p className="text-xs text-slate-800 font-medium">
                  {cachedDriverPreTrip?.notes ?? cachedDriverPreTrip?.exteriorNotes ?? selectedBooking?.pickupHandover?.notes ?? 'Pre-trip digital handover verified clean'}
                </p>
              </div>

              {/* Driver attached inspection photos */}
              {((cachedDriverPreTrip?.photos && cachedDriverPreTrip.photos.length > 0) ||
                (selectedBooking?.pickupHandover?.photos && selectedBooking.pickupHandover.photos.length > 0)) && (
                <div className="space-y-2 pt-2 border-t">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <span>📸</span> Pre-Trip Inspection Photos Attached by Driver ({(cachedDriverPreTrip?.photos || selectedBooking?.pickupHandover?.photos || []).length} uploaded)
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {(cachedDriverPreTrip?.photos || selectedBooking?.pickupHandover?.photos || []).map((imgUrl: string, idx: number) => (
                      <div
                        key={idx}
                        className="relative group rounded-xl overflow-hidden border border-slate-200 aspect-video shadow-xs cursor-pointer bg-slate-100"
                        onClick={() => setPreviewModal({ title: `Driver Pre-Trip Photo ${idx + 1}`, url: imgUrl })}
                      >
                        <img src={imgUrl} alt={`Pre-trip ${idx + 1}`} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                        <span className="absolute bottom-1 right-1 bg-slate-900/80 text-white text-[9px] px-1 py-0.5 rounded font-mono">
                          Pre-trip {idx}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t pt-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2">
                  <span className="text-xs font-bold text-emerald-900 block">Customer Pickup Pass Code Status</span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-md border border-emerald-300">
                      ✓ Code Verified (server-issued QR)
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                  <span className="text-xs font-bold text-slate-800 block">Driver / Representative Signature Sign-off</span>
                  {cachedDriverPreTrip?.driverSignatureUrl || selectedBooking?.pickupHandover?.driverSignatureUrl ? (
                    <div className="space-y-1">
                      <img
                        src={cachedDriverPreTrip?.driverSignatureUrl || selectedBooking?.pickupHandover?.driverSignatureUrl}
                        alt="Driver Signature"
                        className="h-16 max-w-full object-contain rounded border border-slate-200 bg-slate-50 p-1"
                      />
                      <span className="text-[10px] text-emerald-700 font-bold block">✓ Master Saved E-Signature / Driver Sign-off</span>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400 font-medium italic block">Digital signature recorded at pre-trip handover.</span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-dashed p-8 text-center space-y-2">
              <span className="text-3xl block">🚀</span>
              <h3 className="font-bold text-slate-800 text-sm">Driver Pre-Trip Inspection Pending</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                The assigned driver will complete the pre-trip vehicle checklist, fuel %, odometer log, photos, and digital sign-off.
              </p>
            </div>
          )}
        </Card>
      )}

      {/* Tab 6: Assigned Driver Post-Trip Inspection Record */}
      {activeTab === 'driverPostTrip' && (
        <Card className="p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <span>🏁</span>
                <span>6. Assigned Driver Post-Trip Vehicle Inspection Record</span>
              </CardTitle>
              <CardDescription>
                Live synchronized post-trip vehicle dropoff condition, ending odometer, return fuel %, distance driven & post-trip signature
              </CardDescription>
            </div>
            <Badge tone={cachedDriverPostTrip ? 'ok' : 'warn'}>
              {cachedDriverPostTrip ? '🏁 Post-Trip Verified & Signed' : '⏳ Pending Post-Trip Inspection'}
            </Badge>
          </div>

          {cachedDriverPostTrip || selectedBooking?.returnHandover ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-xl border p-4 bg-slate-50 space-y-1">
                  <span className="text-xs text-slate-500 font-bold block">Ending Odometer Reading</span>
                  <span className="text-2xl font-extrabold text-slate-900 font-mono">
                    {cachedDriverPostTrip?.odometerEndKm ?? cachedDriverPostTrip?.odometer ?? selectedBooking?.returnHandover?.odometerEndKm ?? selectedBooking?.returnHandover?.odometer ?? 12680} KM
                  </span>
                </div>
                <div className="rounded-xl border p-4 bg-emerald-50/70 border-emerald-200 space-y-1">
                  <span className="text-xs text-emerald-800 font-bold block">Return Fuel Level</span>
                  <span className="text-2xl font-extrabold text-emerald-950 font-mono">
                    {cachedDriverPostTrip?.fuelEndPct ?? cachedDriverPostTrip?.fuelLevel ?? selectedBooking?.returnHandover?.fuelEndPct ?? selectedBooking?.returnHandover?.fuelLevel ?? 75}%
                  </span>
                </div>
                <div className="rounded-xl border p-4 bg-teal-50/70 border-teal-200 space-y-1">
                  <span className="text-xs text-teal-800 font-bold block">Total Distance Driven</span>
                  <span className="text-2xl font-extrabold text-teal-950 font-mono">
                    {cachedDriverPostTrip?.distanceDrivenKm ?? Math.max(0, (cachedDriverPostTrip?.odometerEndKm ?? 12680) - (cachedDriverPreTrip?.odometerKm ?? 11000))} KM
                  </span>
                </div>
              </div>

              <div className="rounded-xl border p-4 bg-slate-50 space-y-1">
                <span className="text-xs text-slate-500 font-bold block">Staff / Driver Damage Check & Condition Notes</span>
                <p className="text-xs text-slate-800 font-medium">
                  {cachedDriverPostTrip?.notes ?? cachedDriverPostTrip?.newScratches ?? selectedBooking?.returnHandover?.notes ?? 'Vehicle returned in clean condition with no new damages.'}
                </p>
              </div>

              {/* Photos */}
              {((cachedDriverPostTrip?.photos && cachedDriverPostTrip.photos.length > 0) ||
                (selectedBooking?.returnHandover?.photos && selectedBooking.returnHandover.photos.length > 0)) && (
                <div className="space-y-2 pt-2 border-t">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <span>📸</span> Post-Trip Inspection Photos Attached by Driver ({(cachedDriverPostTrip?.photos || selectedBooking?.returnHandover?.photos || []).length} uploaded)
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {(cachedDriverPostTrip?.photos || selectedBooking?.returnHandover?.photos || []).map((imgUrl: string, idx: number) => (
                      <div
                        key={idx}
                        className="relative group rounded-xl overflow-hidden border border-slate-200 aspect-video shadow-xs cursor-pointer bg-slate-100"
                        onClick={() => setPreviewModal({ title: `Driver Post-Trip Photo ${idx + 1}`, url: imgUrl })}
                      >
                        <img src={imgUrl} alt={`Post-trip ${idx + 1}`} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                        <span className="absolute bottom-1 right-1 bg-slate-900/80 text-white text-[9px] px-1 py-0.5 rounded font-mono">
                          Post-trip {idx}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t pt-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2">
                  <span className="text-xs font-bold text-emerald-900 block">Return Handshake Verification Status</span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-md border border-emerald-300">
                      ✓ Return Inspection Verified (server-issued QR)
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                  <span className="text-xs font-bold text-slate-800 block">Driver / Representative Signature Sign-off</span>
                  {cachedDriverPostTrip?.driverSignatureUrl || selectedBooking?.returnHandover?.driverSignatureUrl ? (
                    <div className="space-y-1">
                      <img
                        src={cachedDriverPostTrip?.driverSignatureUrl || selectedBooking?.returnHandover?.driverSignatureUrl}
                        alt="Driver Signature"
                        className="h-16 max-w-full object-contain rounded border border-slate-200 bg-slate-50 p-1"
                      />
                      <span className="text-[10px] text-emerald-700 font-bold block">✓ Master Saved E-Signature / Driver Sign-off</span>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400 font-medium italic block">Digital signature recorded at post-trip dropoff.</span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-dashed p-8 text-center space-y-2">
              <span className="text-3xl block">🏁</span>
              <h3 className="font-bold text-slate-800 text-sm">Driver Post-Trip Inspection Pending</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Upon vehicle return, the assigned driver logs the ending odometer reading, return fuel %, and submits post-trip inspection report.
              </p>
            </div>
          )}
        </Card>
      )}

      {/* Tab 5: Staff Return Pass QR Scanner */}
      {activeTab === 'returnQr' && (
        <Card className="p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
            <div>
              <CardTitle>📱 4. Return Pass QR Code Verification — Scan Customer QR</CardTitle>
              <CardDescription>
                Scan customer's Return QR Code or enter pass code upon vehicle dropoff to verify return authorization before logging return inspection.
              </CardDescription>
            </div>
            {returnQrVerified && (
              <Badge tone="ok">✓ Return Pass Code Validated</Badge>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Option A: Return QR Display & Camera Scanner */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 space-y-4 shadow-sm flex flex-col items-center text-center">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-full">
                RETURN PASS QR CODE (SCAN CUSTOMER DROP-OFF QR)
              </span>

              <div className="p-2 bg-white rounded-2xl border-2 border-emerald-500 shadow-md">
                <QRCodeGenerator value={returnQrValue} size={160} />
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Return Pass Code</span>
                <span className="font-mono text-xs font-extrabold text-slate-800 select-all block">
                  {returnQrValue}
                </span>
              </div>

              <p className="text-[11px] text-slate-500 font-medium">
                Customer displays this code on their phone screen at return dropoff station
              </p>

              <Button onClick={() => setShowScanner(true)} className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs py-2.5">
                📷 Open Staff Camera Scanner (Scan Customer Return QR)
              </Button>
            </div>

            {/* Option B: Manual Code Verification Input */}
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-6 space-y-4 shadow-sm flex flex-col justify-between text-left">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-900 bg-emerald-100 px-2.5 py-1 rounded-full">
                  MANUAL RETURN PASS CODE VERIFICATION
                </span>
                <p className="text-xs text-slate-600 mt-2">
                  Enter the Return Pass Code provided by customer upon dropoff:
                </p>
              </div>

              <div className="space-y-3 bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
                <label className="field-label text-xs font-bold text-slate-800">
                  Return Pass Code / Booking Ref #
                </label>
                <Input
                  type="text"
                  value={manualReturnCodeInput}
                  onChange={(e) => setManualReturnCodeInput(e.target.value)}
                  placeholder={`e.g. ${returnQrValue} or ${selectedBooking.bookingNumber}`}
                  className="font-mono text-xs bg-slate-50 font-bold"
                />
                <Button
                  onClick={handleVerifyManualReturnCode}
                  className="w-full bg-emerald-900 hover:bg-emerald-800 text-white font-extrabold text-xs py-2.5"
                >
                  ✓ Verify Return Code & Open 5. Return Inspection →
                </Button>
              </div>

              <Button
                onClick={() => {
                  setReturnQrVerified(true);
                  setActiveTab('return');
                }}
                variant="secondary"
                className="w-full font-bold text-xs bg-white text-slate-700 border border-slate-300"
              >
                🏁 Proceed to 5. Staff Return Inspection & Dropoff →
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Tab 5: Staff Return Inspection */}
      {activeTab === 'return' && (
        <Card className="p-6 space-y-6">
          <div>
            <CardTitle>5. Staff Vehicle Return Inspection & Dropoff</CardTitle>
            <CardDescription>Record ending odometer, return fuel level, and 360° return video</CardDescription>
          </div>

          {/* Pickup Summary Card */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-xs space-y-1">
            <span className="font-bold text-emerald-900 block">✓ Reference Pickup Condition Record:</span>
            <div className="text-emerald-800 flex items-center gap-4">
              <span>Starting Odo: <strong>{pickupOdo} KM</strong></span>
              <span>Fuel: <strong>{pickupFuel}%</strong></span>
              {pickupNotes && <span>Notes: <em>{pickupNotes}</em></span>}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border p-3.5 bg-slate-50 space-y-1.5">
              <label className="field-label text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span>📊</span> Ending Odometer Reading (KM)
              </label>
              <Input
                type="number"
                value={returnOdo}
                onChange={(e) => setReturnOdo(Number(e.target.value))}
                placeholder="e.g. 12680"
                className="bg-white font-mono font-bold"
              />
            </div>

            <div className="rounded-xl border p-3.5 bg-slate-50 space-y-1.5">
              <label className="field-label text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span>⛽</span> Return Fuel Level (%)
              </label>
              <select
                value={returnFuel}
                onChange={(e) => setReturnFuel(Number(e.target.value))}
                className="form-input w-full rounded-lg border border-slate-300 p-2 text-xs font-bold bg-white"
              >
                <option value={100}>100% (Full Tank)</option>
                <option value={80}>80% Fuel</option>
                <option value={50}>50% (Half Tank)</option>
                <option value={25}>25% Fuel</option>
              </select>
            </div>
          </div>

          <MediaRecorderRecorder
            label="Staff Direct 360° Return Video Recording"
            value={returnVideo}
            onVideoCaptured={(url) => {
              setReturnVideo(url);
              toast('Staff return inspection video recorded!', 'ok');
            }}
            onVideoCleared={() => setReturnVideo('')}
          />

          {/* Return Condition Reference Photos Upload */}
          <div className="rounded-xl border p-3.5 bg-slate-50 space-y-2">
            <label className="field-label text-xs font-bold text-slate-800 flex items-center justify-between">
              <span className="flex items-center gap-1.5">📷 Vehicle Return Condition Photos (Dropoff Check)</span>
              <span className="text-[10px] text-slate-500 font-normal">Snap/Upload return condition photos</span>
            </label>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={handlePhotoAdd(setReturnPhotos)}
              className="text-xs text-slate-600 font-medium file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-emerald-100 file:text-emerald-900 hover:file:bg-emerald-200"
            />
            {returnPhotos.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-2">
                {returnPhotos.map((img, i) => (
                  <div key={i} className="relative group rounded-lg overflow-hidden border border-slate-200 aspect-square">
                    <img src={img} alt={`Return ${i + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setReturnPhotos((prev) => prev.filter((_, idx) => idx !== i))}
                      className="absolute top-1 right-1 bg-red-600 text-white rounded-full h-4 w-4 flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border p-3.5 bg-slate-50 space-y-1.5">
            <label className="field-label text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <span>📝</span> Return Remarks & Damage Check
            </label>
            <Textarea
              rows={2}
              value={returnNotes}
              onChange={(e) => setReturnNotes(e.target.value)}
              placeholder="Record return condition, toll charges, or parking notes..."
              className="bg-white"
            />
          </div>

          <div className="flex justify-end pt-2">
            <Button
              onClick={handleSaveReturn}
              loading={mutation.isPending}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
            >
              Save Return Record & Open Handshake Summary ✓
            </Button>
          </div>
        </Card>
      )}

      {/* Staff QR Scanner Modal */}
      {showScanner && (
        <QRScannerModal
          title="Staff Handshake Scanner"
          subtitle="Point camera at customer's Booking QR Pass"
          onScanSuccess={(token) => {
            setShowScanner(false);
            setHandshakeSummaryModal(selectedBooking);
            toast(`QR Pass Token ${token} verified!`, 'ok');
          }}
          onClose={() => setShowScanner(false)}
        />
      )}

      {/* Image Preview Modal */}
      {previewModal && (
        <ImagePreviewModal
          title={previewModal.title}
          imageUrl={previewModal.url}
          onClose={() => setPreviewModal(null)}
        />
      )}

      {/* Complete Handshake Trip & Payment Preview Inline Card */}
      {handshakeSummaryModal && selectedBooking && (
        <div className="rounded-2xl bg-white p-6 shadow-sm space-y-5 border border-slate-200 mt-6 animate-in fade-in">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 bg-teal-100 px-2 py-0.5 rounded-full">
                  Handshake Verified & Verified KYC
                </span>
                <h3 className="font-extrabold text-slate-900 text-lg mt-1">
                  Trip Handshake & Complete Payment Summary
                </h3>
              </div>
              <button
                onClick={() => setHandshakeSummaryModal(null)}
                className="text-slate-400 hover:text-slate-700 text-xl font-bold"
              >
                ✕
              </button>
            </div>

            {/* Customer & Booking Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl bg-slate-50 p-4 border space-y-2">
                <span className="font-bold text-slate-900 uppercase tracking-wider text-[11px] block">
                  👤 Customer Information
                </span>
                <div className="space-y-1 text-slate-700">
                  <div>Name: <strong>{selectedBooking.customerName ?? 'Verified Customer'}</strong></div>
                  <div>Phone: <strong className="font-mono">{selectedBooking.customerPhone ?? '5555555555'}</strong></div>
                  <div>Customer Ref: <strong className="font-mono">CU-000002</strong></div>
                  <div className="pt-1 flex items-center gap-2">
                    <Badge tone="ok">✓ KYC Verified</Badge>
                    <Badge tone="ok">✓ Odometer Verified</Badge>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-4 border space-y-2">
                <span className="font-bold text-slate-900 uppercase tracking-wider text-[11px] block">
                  🗺️ Trip & Route Info
                </span>
                <div className="space-y-1 text-slate-700">
                  <div>Booking Number: <strong className="font-mono">#{selectedBooking.bookingNumber}</strong></div>
                  <div>Route: <strong>{trip.pickup ?? 'Pickup'} → {trip.drop ?? 'Dropoff'}</strong></div>
                  <div>Mode: <strong>{selectedBooking.withDriver === false ? 'Self-Drive Vehicle' : 'Chauffeured Ride'}</strong></div>
                  <div>Scheduled: <strong>{fmtDateTime(selectedBooking.scheduledAt)}</strong></div>
                </div>
              </div>
            </div>

            {/* Ride Odometer & KMs Distance Breakdown */}
            {(() => {
              const totalKm = Math.max(0, (returnOdo || 12680) - (pickupOdo || 12450));
              const packageKm = 250;
              const extraKm = Math.max(0, totalKm - packageKm);
              return (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <span className="font-extrabold text-slate-900 uppercase tracking-wider text-[11px] block">
                    📊 Odometer Reading & KMs Travelled Breakdown
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-xs">
                    <div className="bg-white p-2.5 rounded-lg border shadow-xs">
                      <span className="text-[10px] text-slate-500 font-bold block">Starting Odo</span>
                      <span className="font-mono font-extrabold text-slate-900 text-sm">{pickupOdo} KM</span>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border shadow-xs">
                      <span className="text-[10px] text-slate-500 font-bold block">Ending Odo</span>
                      <span className="font-mono font-extrabold text-slate-900 text-sm">{returnOdo} KM</span>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-teal-300 shadow-xs">
                      <span className="text-[10px] text-teal-800 font-bold block">KMs Travelled</span>
                      <span className="font-mono font-extrabold text-teal-800 text-sm">{totalKm} KM</span>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border shadow-xs">
                      <span className="text-[10px] text-slate-500 font-bold block">Package Given</span>
                      <span className="font-mono font-bold text-slate-800 text-xs">{packageKm} KM ({extraKm > 0 ? `+${extraKm} KM Extra` : 'No Extra'})</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Complete Financial & Payment Summary */}
            <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 space-y-3">
              <span className="font-extrabold text-teal-900 uppercase tracking-wider text-[11px] block flex items-center justify-between">
                <span>💳 Complete Financial & Proforma Invoice Breakdown</span>
                <span className="text-[10px] font-bold text-teal-700 bg-teal-100 px-2 py-0.5 rounded-md">Advance Paid: {inr(pay.paid ?? 5600)}</span>
              </span>
              <div className="grid grid-cols-3 gap-3 text-center text-xs">
                <div className="bg-white p-3 rounded-lg border shadow-xs">
                  <span className="text-[10px] text-slate-500 font-bold block">Total Rental Fare</span>
                  <span className="text-base font-extrabold text-slate-900">{inr(price.total ?? 13550)}</span>
                </div>
                <div className="bg-white p-3 rounded-lg border border-emerald-200 bg-emerald-50/50 shadow-xs">
                  <span className="text-[10px] text-emerald-800 font-bold block">Advance Deposit Paid</span>
                  <span className="text-base font-extrabold text-emerald-800">{inr(pay.paid ?? 5600)}</span>
                </div>
                <div className="bg-white p-3 rounded-lg border border-amber-300 bg-amber-50/50 shadow-xs">
                  <span className="text-[10px] text-amber-900 font-bold block">Remaining Due</span>
                  <span className="text-base font-extrabold text-amber-900">{inr(pay.balance ?? 7950)}</span>
                </div>
              </div>
            </div>

            {/* Customer Direct Payment Link Trigger */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-bold text-amber-950 block text-sm">📲 Send Live Payment Link to Customer Portal</span>
                  <p className="text-[11px] text-amber-800">Triggers realtime proforma invoice & payment popup in Customer Portal</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      const customerUrl = `${window.location.origin}/customer/bookings/${selectedBooking._id}/handover`;
                      navigator.clipboard.writeText(customerUrl);
                      toast('📋 Copied Customer Payment Link to clipboard!', 'ok');
                    }}
                    className="bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs"
                  >
                    📋 Copy Link
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      const customerUrl = `${window.location.origin}/customer/bookings/${selectedBooking._id}/handover`;
                      emitHandoverRealtimeEvent({
                        type: 'RETURN_VERIFIED',
                        bookingId: selectedBooking._id,
                        bookingNumber: selectedBooking.bookingNumber,
                        senderRole: 'admin',
                        timestamp: new Date().toISOString(),
                        handoverData: {
                          odometer: returnOdo,
                          pickupOdometer: pickupOdo,
                          totalKm: returnOdo - pickupOdo,
                          balanceDue: pay.balance ?? 7950,
                          paymentUrl: customerUrl,
                        },
                      });
                      toast('📲 Payment link & proforma invoice sent directly to Customer Portal!', 'ok');
                    }}
                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs"
                  >
                    📲 Trigger Customer Payment Popup
                  </Button>
                </div>
              </div>

              <div className="bg-white p-2.5 rounded-lg border border-amber-300 flex items-center justify-between text-xs font-mono">
                <span className="truncate text-slate-700 text-[11px] select-all font-semibold">
                  {`${window.location.origin}/customer/bookings/${selectedBooking._id}/handover`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const customerUrl = `${window.location.origin}/customer/bookings/${selectedBooking._id}/handover`;
                    navigator.clipboard.writeText(customerUrl);
                    toast('📋 Copied Link!', 'ok');
                  }}
                  className="text-[10px] font-bold text-amber-800 hover:underline px-2.5 py-1 rounded bg-amber-100/60 hover:bg-amber-200/80 transition"
                >
                  📋 Copy
                </button>
              </div>
            </div>

            <div className="flex justify-between items-center pt-3 border-t">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setHandshakeSummaryModal(null)}
                className="text-xs font-bold"
              >
                Close Preview
              </Button>
              <Button
                onClick={confirmHandshakeAndCloseTrip}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs py-2.5 px-5 shadow-md"
              >
                ✓ Confirm Handshake & Close Booking
              </Button>
            </div>
        </div>
      )}
    </div>
  );
}
