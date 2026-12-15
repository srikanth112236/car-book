import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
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
import { bookingsApi, uploadInspectionVideoBlob, uploadInspectionPhotoBlob, isTransientUploadError, isAbortError } from '@/features/bookings/api/bookings.api';
import { api } from '@/lib/api-client';
import { QRCodeGenerator } from '@/shared/components/ui/QRCodeGenerator';
import { ImagePreviewModal } from '@/shared/components/ui/ImagePreviewModal';
import { QRScannerModal } from '@/shared/components/ui/QRScannerModal';
import { emitHandoverRealtimeEvent, subscribeHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';
import { validateHandshakeCode } from '@/shared/lib/qr-tokens';
import { saveHandoverMedia, getHandoverMedia, compressImageFile, resolveMediaUrl, clearHandoverMedia, resolveActiveScope } from '@/shared/lib/handover-db';
import {
  blobToObjectUrl,
  isLocalMediaUrl,
  listQueuedInspections,
  mediaUrlToBlob,
  queueInspection,
  removeQueuedInspectionForBooking,
  revokeLocalMediaUrl,
  type QueuedInspection,
} from '@/shared/lib/offline-queue';
import { flushQueuedInspections } from '@/features/bookings/offline/sync';
import { inr, fmtDateTime } from '@/lib/format';
import { useBranchStore } from '@/app/branch-store';
import { useAuthStore } from '@/app/store';
import { TripHandshakeSummaryModal } from '@/features/bookings/components/TripHandshakeSummaryModal';
import { DoorstepPanel } from '@/features/bookings/components/DoorstepPanel';
import { DamageClaimPanel } from '@/features/bookings/components/DamageClaimPanel';
import { InfoHeader } from '@/shared/components/feedback/InfoHelp';
import {
  ApprovalBar,
  ConfirmDanger,
  DataList,
  InlineError,
  MediaTile,
  Section,
  StatusPill,
  StepRail,
} from '@/shared/components/patterns';
import { assetClassLabel } from '@/features/fleet/fleet-copy';
import { resolveImageUrl } from '@/features/customer-portal/pages/PortalMorePages';

async function draftPhotosForStorage(values: string[]): Promise<Array<Blob | string>> {
  const rows = await Promise.all(
    values.map(async (value) => {
      if (!value) return '';
      if (!isLocalMediaUrl(value)) return value;
      try {
        return await mediaUrlToBlob(value);
      } catch {
        return '';
      }
    }),
  );
  return rows.filter(Boolean) as Array<Blob | string>;
}

function draftPhotosFromStorage(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .map((value) => {
      if (value instanceof Blob) return blobToObjectUrl(value);
      if (typeof value === 'string' && value) return resolveMediaUrl(value);
      return '';
    })
    .filter(Boolean);
}

async function storedVideoForDraft(value?: string): Promise<{ blob: Blob; mime: string } | { ref: string } | null> {
  if (!value) return null;
  if (isLocalMediaUrl(value)) {
    try {
      const blob = await mediaUrlToBlob(value);
      return { blob, mime: blob.type || 'video/webm' };
    } catch {
      return null;
    }
  }
  return { ref: value };
}

function videoFromStoredDraft(value: any): string {
  if (!value) return '';
  if (typeof Blob !== 'undefined' && value instanceof Blob) return blobToObjectUrl(value);
  if (value?.blob instanceof Blob) return blobToObjectUrl(value.blob);
  if (typeof value?.ref === 'string') return resolveMediaUrl(value.ref);
  if (typeof value === 'string') return resolveMediaUrl(value);
  return '';
}

export function AdminHandoverPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const can = useCan();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [filterStage, setFilterStage] = useState<'all' | 'pickup' | 'return' | 'completed'>('all');

  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['admin', 'bookings', 'all'],
    queryFn: () => bookingsApi.all().catch(() => null),
  });

  const { data: singleBookingData } = useQuery({
    queryKey: ['admin', 'booking', id],
    queryFn: () => (id ? bookingsApi.get(id).catch(() => null) : null),
    enabled: Boolean(id),
  });

  /** Asset-class checklists configured in Paperwork & safety. */
  const { data: inspectionTemplates } = useQuery({
    queryKey: ['inspections', 'templates'],
    queryFn: () => api<any[]>('/inspections/templates').catch(() => []),
    enabled: can('inspection.view'),
  });

  const fetchedList: any[] = Array.isArray(bookingsData)
    ? bookingsData
    : (bookingsData as any)?.data || (bookingsData as any)?.items || (bookingsData as any)?.bookings || [];

  // Server data is the only source of truth. Local status overrides are
  // deliberately not merged here: they caused different admin browsers to
  // display different states for the same booking.
  const bookingsList = fetchedList;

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
          }));
          saveHandoverMedia(`wh-booking-kyc-${event.bookingId}`, event.kycData);
          saveHandoverMedia(`wh-booking-kyc-${event.bookingNumber}`, event.kycData);
        }
        toast(`Customer submitted KYC documents for booking #${event.bookingNumber}.`, 'ok');
      } else if (event.type === 'PAYMENT_COMPLETED') {
        toast(`Customer completed the remaining payment. Booking #${event.bookingNumber} is settled.`, 'ok');
      } else {
        toast(
          `Handover update from ${event.senderRole}: ${event.type} on booking #${event.bookingNumber}`,
          'ok'
        );
      }
    });
    return () => unsubscribe();
  }, [queryClient, toast]);

  const selectedBooking = useMemo(() => {
    if (!id) return null;
    const found = bookingsList.find((b) => b._id === id || b.bookingNumber === id);
    if (singleBookingData && ((singleBookingData as any)._id === id || (singleBookingData as any).bookingNumber === id)) {
      return {
        ...(found || {}),
        ...singleBookingData,
        customer: (singleBookingData as any).customer || found?.customer,
        kycDocuments: (singleBookingData as any).kycDocuments || found?.kycDocuments,
      };
    }
    return found || null;
  }, [id, bookingsList, singleBookingData]);

  const assetClass = String(
    (selectedBooking as any)?.assetClass ||
      (selectedBooking as any)?.vehicle?.assetClass ||
      'car',
  );
  const meterUnit: 'km' | 'hours' =
    String((selectedBooking as any)?.vehicle?.meterType || (selectedBooking as any)?.meterType || 'km') === 'hours'
      ? 'hours'
      : 'km';
  const meterLabel = meterUnit === 'hours' ? 'engine hours' : 'odometer reading';
  const usageSettlement = (selectedBooking as any)?.usageSettlement;

  const activeTemplate = useMemo(() => {
    const list = Array.isArray(inspectionTemplates) ? inspectionTemplates : [];
    return (
      list.find((template: any) => String(template.assetClass) === assetClass && template.active !== false) ||
      list.find((template: any) => !template.assetClass) ||
      null
    );
  }, [inspectionTemplates, assetClass]);

  const templateItems = useMemo<any[]>(
    () => (Array.isArray(activeTemplate?.items) ? activeTemplate.items : []),
    [activeTemplate],
  );

  const [pickupChecklist, setPickupChecklist] = useState<Record<string, any>>({});
  const [returnChecklist, setReturnChecklist] = useState<Record<string, any>>({});
  const [pickupDraftChecklist, setPickupDraftChecklist] = useState<Record<string, any> | null>(null);
  const [returnDraftChecklist, setReturnDraftChecklist] = useState<Record<string, any> | null>(null);

  useEffect(() => {
    const defaults: Record<string, any> = {};
    for (const item of templateItems) {
      const key = String(item.key || item.label || '');
      if (!key) continue;
      defaults[key] = item.type === 'boolean' ? false : '';
    }
    const pickupSaved = (selectedBooking as any)?.pickupHandover || {};
    const returnSaved = (selectedBooking as any)?.returnHandover || {};
    for (const key of Object.keys(defaults)) {
      if (pickupSaved[key] !== undefined) defaults[key] = pickupSaved[key];
    }
    setPickupChecklist({ ...defaults, ...(pickupDraftChecklist || {}) });
    for (const key of Object.keys(defaults)) {
      if (returnSaved[key] !== undefined) defaults[key] = returnSaved[key];
    }
    setReturnChecklist({ ...defaults, ...(returnDraftChecklist || {}) });
  }, [selectedBooking?._id, activeTemplate?._id, templateItems, pickupDraftChecklist, returnDraftChecklist]);

  const [activeTab, setActiveTab] = useState<'kyc' | 'pickupQr' | 'pickup' | 'returnQr' | 'return' | 'close'>('pickupQr');
  const [pickupError, setPickupError] = useState<string | null>(null);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [cachedDriverPreTrip, setCachedDriverPreTrip] = useState<any>(null);
  const [cachedDriverPostTrip, setCachedDriverPostTrip] = useState<any>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [previewModal, setPreviewModal] = useState<{ title: string; url: string } | null>(null);
  const [handshakeSummaryModal, setHandshakeSummaryModal] = useState<any | null>(null);
  const [manualCodeInput, setManualCodeInput] = useState('');
  const [manualReturnCodeInput, setManualReturnCodeInput] = useState('');
  const [pickupQrVerified, setPickupQrVerified] = useState(false);
  const [returnQrVerified, setReturnQrVerified] = useState(false);
  const [showPickupQrAgain, setShowPickupQrAgain] = useState(false);
  const [showReturnQrAgain, setShowReturnQrAgain] = useState(false);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [queuedForBooking, setQueuedForBooking] = useState<QueuedInspection[]>([]);
  const [queuedTotal, setQueuedTotal] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [pickupUpload, setPickupUpload] = useState<{
    video: number | null;
    photos: Record<number, number | null>;
  }>({
    video: null,
    photos: {},
  });
  const [returnUpload, setReturnUpload] = useState<{
    video: number | null;
    photos: Record<number, number | null>;
  }>({
    video: null,
    photos: {},
  });
  const [draftRestored, setDraftRestored] = useState<{ pickup: boolean; return: boolean }>({
    pickup: false,
    return: false,
  });
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [discardDraft, setDiscardDraft] = useState<'pickup' | 'return' | null>(null);
  const [activeUpload, setActiveUpload] = useState<'pickup' | 'return' | null>(null);
  const uploadControllers = useRef<Record<'pickup' | 'return', AbortController | null>>({
    pickup: null,
    return: null,
  });
  const lastLoadedBookingRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      uploadControllers.current.pickup?.abort();
      uploadControllers.current.return?.abort();
    };
  }, []);

  const handlePhotoAdd = (setter: React.Dispatch<React.SetStateAction<string[]>>) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    let failed = 0;
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) {
        toast(`${file.name} is not an image. Choose a photo instead.`, 'danger');
        failed += 1;
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast(`${file.name} is larger than 10 MB. Take a smaller photo or reduce its size.`, 'danger');
        failed += 1;
        continue;
      }
      const compressed = await compressImageFile(file);
      if (compressed) setter((prev) => [...prev, compressed]);
      else failed += 1;
    }
    if (failed > 0) {
      toast(
        `${failed} photo${failed === 1 ? ' could' : 's could'} not be read on this device. Your other photos were kept.`,
        'danger',
      );
    }
    e.target.value = '';
  };

  const copyPassCode = async (value: string, label: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast(`${label} copied.`, 'ok');
    } catch {
      toast(`Select the ${label.toLowerCase()} and copy it manually.`, 'danger');
    }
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

    // QR validity was verified by the server. The durable inspection record
    // is written only when the staff inspection is submitted below.

    emitHandoverRealtimeEvent({
      type: 'PICKUP_QR_VERIFIED',
      bookingId: selectedBooking._id,
      bookingNumber: selectedBooking.bookingNumber,
      senderRole: 'admin',
      timestamp: new Date().toISOString(),
    });

    toast(`Pickup code verified for booking #${selectedBooking.bookingNumber}. Next: record the pickup inspection.`, 'ok');
    setPickupQrVerified(true);
    setActiveTab('pickup');
  };

  const handleVerifyManualReturnCode = async () => {
    if (!selectedBooking) return;
    const pickupRecorded = Boolean(
      selectedBooking.pickupHandover?.status ||
        selectedBooking.pickupHandover?.completedAt ||
        ['Ride Started', 'Ride In Progress', 'Completed'].includes(String(selectedBooking.status)),
    );
    if (!pickupRecorded) {
      toast('Record the pickup handover before verifying the return pass.', 'danger');
      setActiveTab('pickup');
      return;
    }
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

    // QR validity was verified by the server. The durable return inspection
    // is written only when staff submit the inspection.

    emitHandoverRealtimeEvent({
      type: 'RETURN_QR_VERIFIED',
      bookingId: selectedBooking._id,
      bookingNumber: selectedBooking.bookingNumber,
      senderRole: 'admin',
      timestamp: new Date().toISOString(),
    });

    toast(`Return code verified for booking #${selectedBooking.bookingNumber}. Next: record the return inspection.`, 'ok');
    setReturnQrVerified(true);
    setActiveTab('return');
  };

  // Pickup Handover States
  const [pickupOdo, setPickupOdo] = useState<string>('');
  const [pickupFuel, setPickupFuel] = useState<string>('');
  const [pickupNotes, setPickupNotes] = useState<string>('');
  const [pickupVideo, setPickupVideo] = useState<string>('');
  const [pickupPhotos, setPickupPhotos] = useState<string[]>([]);

  // Return Handover States
  const [returnOdo, setReturnOdo] = useState<string>('');
  const [returnFuel, setReturnFuel] = useState<string>('');
  const [returnNotes, setReturnNotes] = useState<string>('');
  const [returnVideo, setReturnVideo] = useState<string>('');
  const [returnPhotos, setReturnPhotos] = useState<string[]>([]);

  useEffect(() => {
    let isMounted = true;
    if (selectedBooking) {
      const isNewBooking = lastLoadedBookingRef.current !== selectedBooking._id;
      if (isNewBooking) {
        lastLoadedBookingRef.current = selectedBooking._id;
        // Reset state only when switching to a different booking
        setPickupOdo('');
        setPickupFuel('');
        setPickupNotes('');
        setPickupVideo('');
        setPickupPhotos([]);
        setReturnOdo('');
        setReturnFuel('');
        setReturnNotes('');
        setReturnVideo('');
        setReturnPhotos([]);
        setManualCodeInput('');
        setManualReturnCodeInput('');
        setShowPickupQrAgain(false);
        setShowReturnQrAgain(false);
        setPickupQrVerified(false);
        setReturnQrVerified(false);
        setDraftRestored({ pickup: false, return: false });
        setDraftHydrated(false);
        setPickupDraftChecklist(null);
        setReturnDraftChecklist(null);
        setActiveTab(
          selectedBooking.status === 'Completed'
            ? 'close'
            : selectedBooking.status === 'Ride Started' || selectedBooking.status === 'Ride In Progress'
              ? 'returnQr'
              : 'pickupQr',
        );
      }

      const isServerPickupDone = Boolean(
        selectedBooking.pickupHandover?.qrVerified ||
        selectedBooking.pickupHandover?.scannedAt ||
        ['Ride Started', 'Ride In Progress', 'Completed'].includes(selectedBooking.status)
      );
      if (isServerPickupDone) setPickupQrVerified(true);

      const isServerReturnDone = Boolean(
        selectedBooking.returnHandover?.qrVerified ||
        selectedBooking.returnHandover?.scannedAt ||
        selectedBooking.status === 'Completed'
      );
      if (isServerReturnDone) setReturnQrVerified(true);

      const loadInspectionData = async () => {
        // 0. KYC Documents: check IndexedDB
        const kycDbId = await getHandoverMedia(`wh-booking-kyc-${selectedBooking._id}`);
        const kycDbNum = await getHandoverMedia(`wh-booking-kyc-${selectedBooking.bookingNumber}`);
        const phone = selectedBooking.customerPhone || selectedBooking.customer?.phone || selectedBooking.phone;
        const kycDbProf = phone ? await getHandoverMedia(`wh-profile-${phone}`) : null;

        const kycVal = kycDbId || kycDbNum || kycDbProf;
        if (kycVal && isMounted) {
          setCachedKycMap((prev) => ({
            ...prev,
            [selectedBooking._id]: kycVal,
            [selectedBooking.bookingNumber]: kycVal,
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

        // Priority: server handover first. Local caches are only an offline
        // backup for a record that has not reached the server yet.
        const localPickup = pickDbId || pickDbNum || pickLs;
        const serverPickup = selectedBooking.pickupHandover;
        const pickup = serverPickup || localPickup;
        if (pickup && isMounted) {
          const oVal = pickup.odometerKm ?? pickup.odometer;
          const fVal = pickup.fuelLevelPct ?? pickup.fuelLevel;
          const nVal = pickup.notes || pickup.exteriorNotes;
          if (oVal !== undefined && oVal !== null) setPickupOdo(String(oVal));
          if (fVal !== undefined && fVal !== null) setPickupFuel(String(fVal));
          if (nVal !== undefined) setPickupNotes(nVal);
          if (pickup.photos && pickup.photos.length > 0) setPickupPhotos(draftPhotosFromStorage(pickup.photos));
          if (pickup.qrVerified || pickup.scannedAt) setPickupQrVerified(true);
          const draftHasContent = Boolean(
            localPickup &&
              (localPickup.odometer != null ||
                localPickup.meterReading != null ||
                localPickup.fuelLevel != null ||
                String(localPickup.notes || '').trim() ||
                (localPickup.photos && localPickup.photos.length) ||
                localPickup.hasVideo ||
                (localPickup.videoUrl && localPickup.videoUrl !== 'RECORDED') ||
                Object.values(localPickup.checklist || {}).some(
                  (value) => value !== '' && value !== false && value !== null && value !== undefined,
                )),
          );
          if (!serverPickup && localPickup?.draft && draftHasContent) {
            setDraftRestored((prev) => ({ ...prev, pickup: true }));
            setPickupDraftChecklist(
              localPickup.checklist && typeof localPickup.checklist === 'object'
                ? localPickup.checklist
                : null,
            );
          }
        }

        // Check dedicated video key for pickup so large 360° videos are never lost
        const dedicatedPickVideo =
          (await getHandoverMedia(`wh-handover-pickup-video-${selectedBooking._id}`)) ||
          (await getHandoverMedia(`wh-handover-pickup-video-${selectedBooking.bookingNumber}`));
        const finalPickVideo =
          videoFromStoredDraft(dedicatedPickVideo) ||
          (pickup?.videoUrl && pickup.videoUrl !== 'RECORDED' ? resolveMediaUrl(pickup.videoUrl) : '');
        if (finalPickVideo && isMounted) setPickupVideo(finalPickVideo);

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

        // Priority: server handover first, then offline backup.
        const localReturn = retDbId || retDbNum || retLs;
        const serverReturn = selectedBooking.returnHandover;
        const ret = serverReturn || localReturn;
        if (ret && isMounted) {
          const oVal = ret.odometerEndKm ?? ret.odometer;
          const fVal = ret.fuelEndPct ?? ret.fuelLevel;
          const nVal = ret.notes || ret.newScratches;
          if (oVal !== undefined && oVal !== null) setReturnOdo(String(oVal));
          if (fVal !== undefined && fVal !== null) setReturnFuel(String(fVal));
          if (nVal !== undefined) setReturnNotes(nVal);
          if (ret.photos && ret.photos.length > 0) setReturnPhotos(draftPhotosFromStorage(ret.photos));
          if (ret.qrVerified || ret.scannedAt) setReturnQrVerified(true);
          const draftHasContent = Boolean(
            localReturn &&
              (localReturn.odometer != null ||
                localReturn.meterReading != null ||
                localReturn.fuelLevel != null ||
                String(localReturn.notes || '').trim() ||
                (localReturn.photos && localReturn.photos.length) ||
                localReturn.hasVideo ||
                (localReturn.videoUrl && localReturn.videoUrl !== 'RECORDED') ||
                Object.values(localReturn.checklist || {}).some(
                  (value) => value !== '' && value !== false && value !== null && value !== undefined,
                )),
          );
          if (!serverReturn && localReturn?.draft && draftHasContent) {
            setDraftRestored((prev) => ({ ...prev, return: true }));
            setReturnDraftChecklist(
              localReturn.checklist && typeof localReturn.checklist === 'object'
                ? localReturn.checklist
                : null,
            );
          }
        }

        // Check dedicated video key for return so large 360° videos are never lost
        const dedicatedRetVideo =
          (await getHandoverMedia(`wh-handover-return-video-${selectedBooking._id}`)) ||
          (await getHandoverMedia(`wh-handover-return-video-${selectedBooking.bookingNumber}`));
        const finalRetVideo =
          videoFromStoredDraft(dedicatedRetVideo) ||
          (ret?.videoUrl && ret.videoUrl !== 'RECORDED' ? resolveMediaUrl(ret.videoUrl) : '');
        if (finalRetVideo && isMounted) setReturnVideo(finalRetVideo);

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

      void loadInspectionData().finally(() => {
        if (isMounted) setDraftHydrated(true);
      });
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
        setActiveTab('close');
      } else {
        setActiveTab('pickupQr');
      }
    }
  }, [selectedBooking?._id, activeBookingId]);

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const refreshQueueState = useCallback(async () => {
    const active = resolveActiveScope();
    const rows = await listQueuedInspections(active.companyId, active.userId);
    setQueuedTotal(rows.length);
    if (!selectedBooking?._id) {
      setQueuedForBooking([]);
      return;
    }
    setQueuedForBooking(rows.filter((row) => row.bookingId === selectedBooking._id));
  }, [selectedBooking?._id]);

  useEffect(() => {
    void refreshQueueState();
    const onChange = () => void refreshQueueState();
    window.addEventListener('wh-offline-queue-change', onChange);
    return () => window.removeEventListener('wh-offline-queue-change', onChange);
  }, [refreshQueueState]);

  const syncQueued = async () => {
    if (!online) {
      toast('You are offline. The saved handover will sync when the connection returns.', 'ok');
      return;
    }
    setSyncing(true);
    try {
      const result = await flushQueuedInspections();
      if (result.synced > 0) {
        toast(
          result.merged > 0
            ? `${result.merged} saved handover${result.merged === 1 ? '' : 's'} merged into a submitted record.`
            : `${result.synced} saved handover${result.synced === 1 ? '' : 's'} synced.`,
          'ok',
        );
        await queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
        if (selectedBooking) {
          await queryClient.invalidateQueries({ queryKey: ['admin', 'booking', selectedBooking._id] });
        }
      }
      if (result.failed > 0) {
        toast(result.firstError || 'A saved handover could not be synced.', 'danger');
      }
      if (result.remaining === 0 && result.synced > 0) {
        setDraftRestored({ pickup: false, return: false });
      }
      await refreshQueueState();
    } finally {
      setSyncing(false);
    }
  };

  const discardLocalDraft = async (type: 'pickup' | 'return') => {
    if (!selectedBooking) return;
    if (type === 'pickup') {
      pickupPhotos.forEach(revokeLocalMediaUrl);
      revokeLocalMediaUrl(pickupVideo);
    } else {
      returnPhotos.forEach(revokeLocalMediaUrl);
      revokeLocalMediaUrl(returnVideo);
    }
    await clearHandoverMedia(`wh-handover-${type}-${selectedBooking._id}`);
    await clearHandoverMedia(`wh-handover-${type}-video-${selectedBooking._id}`);
    if (type === 'pickup') {
      setPickupOdo('');
      setPickupFuel('');
      setPickupNotes('');
      setPickupVideo('');
      setPickupPhotos([]);
      setPickupDraftChecklist(null);
    } else {
      setReturnOdo('');
      setReturnFuel('');
      setReturnNotes('');
      setReturnVideo('');
      setReturnPhotos([]);
      setReturnDraftChecklist(null);
    }
    setDraftRestored((prev) => ({ ...prev, [type]: false }));
    setDiscardDraft(null);
    toast('Draft discarded from this device.', 'ok');
  };

  const cancelUpload = (type: 'pickup' | 'return') => {
    uploadControllers.current[type]?.abort();
  };

  const finishUpload = (type: 'pickup' | 'return') => {
    uploadControllers.current[type] = null;
    setActiveUpload((current) => (current === type ? null : current));
  };

  useEffect(() => {
    if (!draftHydrated || !selectedBooking) return;
    const locked =
      ['submitted', 'approved', 'recorded_legacy'].includes(String(selectedBooking.pickupHandover?.status)) ||
      selectedBooking.status === 'Completed';
    const hasContent =
      pickupOdo.trim() !== '' ||
      pickupFuel !== '' ||
      pickupNotes.trim() !== '' ||
      pickupPhotos.length > 0 ||
      Boolean(pickupVideo) ||
      Object.values(pickupChecklist).some(
        (value) => value !== '' && value !== false && value !== null && value !== undefined,
      );
    if (locked || !hasContent) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        const photos = await draftPhotosForStorage(pickupPhotos);
        await saveHandoverMedia(`wh-handover-pickup-${selectedBooking._id}`, {
          odometer: pickupOdo === '' ? undefined : Number(pickupOdo),
          meterReading: pickupOdo === '' ? undefined : Number(pickupOdo),
          meterUnit,
          fuelLevel: pickupFuel === '' ? undefined : Number(pickupFuel),
          notes: pickupNotes,
          photos,
          hasVideo: Boolean(pickupVideo),
          checklist: pickupChecklist,
          draft: true,
          updatedAt: new Date().toISOString(),
        });
      })();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [
    draftHydrated,
    selectedBooking?._id,
    selectedBooking?.status,
    selectedBooking?.pickupHandover?.status,
    pickupOdo,
    pickupFuel,
    pickupNotes,
    pickupPhotos,
    pickupChecklist,
    meterUnit,
  ]);

  useEffect(() => {
    if (!draftHydrated || !selectedBooking) return;
    const locked =
      ['submitted', 'approved', 'recorded_legacy'].includes(String(selectedBooking.returnHandover?.status)) ||
      selectedBooking.status === 'Completed';
    const hasContent =
      returnOdo.trim() !== '' ||
      returnFuel !== '' ||
      returnNotes.trim() !== '' ||
      returnPhotos.length > 0 ||
      Boolean(returnVideo) ||
      Object.values(returnChecklist).some(
        (value) => value !== '' && value !== false && value !== null && value !== undefined,
      );
    if (locked || !hasContent) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        const photos = await draftPhotosForStorage(returnPhotos);
        await saveHandoverMedia(`wh-handover-return-${selectedBooking._id}`, {
          odometer: returnOdo === '' ? undefined : Number(returnOdo),
          meterReading: returnOdo === '' ? undefined : Number(returnOdo),
          meterUnit,
          fuelLevel: returnFuel === '' ? undefined : Number(returnFuel),
          notes: returnNotes,
          photos,
          hasVideo: Boolean(returnVideo),
          checklist: returnChecklist,
          draft: true,
          updatedAt: new Date().toISOString(),
        });
      })();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [
    draftHydrated,
    selectedBooking?._id,
    selectedBooking?.status,
    selectedBooking?.returnHandover?.status,
    returnOdo,
    returnFuel,
    returnNotes,
    returnPhotos,
    returnChecklist,
    meterUnit,
  ]);

  useEffect(() => {
    if (!draftHydrated || !selectedBooking) return;
    const locked =
      ['submitted', 'approved', 'recorded_legacy'].includes(String(selectedBooking.pickupHandover?.status)) ||
      selectedBooking.status === 'Completed';
    if (locked) return;
    const key = `wh-handover-pickup-video-${selectedBooking._id}`;
    const timer = window.setTimeout(() => {
      void (async () => {
        if (pickupVideo) {
          const stored = await storedVideoForDraft(pickupVideo);
          if (stored) await saveHandoverMedia(key, stored);
          else await clearHandoverMedia(key);
        } else {
          await clearHandoverMedia(key);
        }
      })();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    draftHydrated,
    selectedBooking?._id,
    selectedBooking?.status,
    selectedBooking?.pickupHandover?.status,
    pickupVideo,
  ]);

  useEffect(() => {
    if (!draftHydrated || !selectedBooking) return;
    const locked =
      ['submitted', 'approved', 'recorded_legacy'].includes(String(selectedBooking.returnHandover?.status)) ||
      selectedBooking.status === 'Completed';
    if (locked) return;
    const key = `wh-handover-return-video-${selectedBooking._id}`;
    const timer = window.setTimeout(() => {
      void (async () => {
        if (returnVideo) {
          const stored = await storedVideoForDraft(returnVideo);
          if (stored) await saveHandoverMedia(key, stored);
          else await clearHandoverMedia(key);
        } else {
          await clearHandoverMedia(key);
        }
      })();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    draftHydrated,
    selectedBooking?._id,
    selectedBooking?.status,
    selectedBooking?.returnHandover?.status,
    returnVideo,
  ]);

  // Load KYC documents for all master list bookings from IndexedDB
  useEffect(() => {
    let isMounted = true;
    const loadAllKyc = async () => {
      for (const b of bookingsList) {
        if (!b._id) continue;
        const kId = await getHandoverMedia(`wh-booking-kyc-${b._id}`);
        const kNum = await getHandoverMedia(`wh-booking-kyc-${b.bookingNumber}`);
        const phone = b.customerPhone || b.customer?.phone || b.phone;
        const kProf = phone ? await getHandoverMedia(`wh-profile-${phone}`) : null;
        const val = kId || kNum || kProf;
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
    mutationFn: (payload: { bookingId: string; type: 'kyc' | 'pickup' | 'return'; kycData?: any; handoverData?: any; companyId?: string }) => {
      const data = payload.handoverData || {};
      return bookingsApi.submitInspection({
        bookingId: payload.bookingId,
        type: payload.type,
        checklist: data,
        // Only KYC evidence uses the media map. Handover media is stored as
        // private file refs inside the checklist, never as base64 in Mongo.
        media: payload.type === 'kyc' ? { ...(payload.kycData || {}) } : {},
        signatures: data.signatures || {},
        odometer: data.odometer,
        fuelLevel: data.fuelLevel,
        notes: data.notes,
        damage: data.damage || [],
      });
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
      if (selectedBooking) {
        void queryClient.invalidateQueries({ queryKey: ['admin', 'booking'] });
      }
      toast(
        variables.type === 'kyc'
          ? 'Customer documents submitted for approval.'
          : 'Handover submitted. It becomes effective after approval.',
        'ok',
      );

      if (selectedBooking && variables.type !== 'kyc') {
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
      // Transport failures are queued on this device by the handover handler;
      // do not show a misleading "not saved" toast for them.
      if (isTransientUploadError(err)) return;
      toast(
        err?.message ||
          'The handover was not saved. Check the checklist, readings and payment balance, then try again.',
        'danger',
      );
    },
  });

  const [approvingType, setApprovingType] = useState<'kyc' | 'pickup' | 'return' | null>(null);
  const [pendingSelfApproval, setPendingSelfApproval] = useState<'kyc' | 'pickup' | 'return' | null>(null);

  const performApproval = async (type: 'kyc' | 'pickup' | 'return', overrideReason?: string) => {
    if (!selectedBooking) return;
    const record =
      type === 'pickup'
        ? selectedBooking.pickupHandover
        : type === 'return'
          ? selectedBooking.returnHandover
          : selectedBooking.kycDocuments;
    const inspectionId = record?.inspectionId;
    if (!inspectionId) {
      toast('No submitted record was found to approve.', 'danger');
      return;
    }
    setApprovingType(type);
    try {
      await api(`/inspections/${inspectionId}/approve`, { method: 'POST', body: { overrideReason } });
      toast(
        type === 'pickup'
          ? 'Pickup handover approved.'
          : type === 'return'
            ? 'Return handover approved.'
            : 'Customer documents approved.',
        'ok',
      );
      await queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'booking'] });
      if (type === 'pickup') setActiveTab('returnQr');
      if (type === 'return') setHandshakeSummaryModal(selectedBooking);
    } catch (err: any) {
      toast(err?.message || 'We could not approve this record.', 'danger');
    } finally {
      setApprovingType(null);
    }
  };

  const approveRecord = (type: 'kyc' | 'pickup' | 'return') => {
    if (!selectedBooking) return;
    const record =
      type === 'pickup'
        ? selectedBooking.pickupHandover
        : type === 'return'
          ? selectedBooking.returnHandover
          : selectedBooking.kycDocuments;
    const mine = record?.submittedBy && user?._id && String(record.submittedBy) === String(user._id);
    if (mine) {
      setPendingSelfApproval(type);
      return;
    }
    void performApproval(type);
  };

  const approveHandover = (type: 'pickup' | 'return') => approveRecord(type);

  const renderTemplateChecklist = (
    values: Record<string, any>,
    setValues: React.Dispatch<React.SetStateAction<Record<string, any>>>,
  ) => {
    if (!templateItems.length) {
      return (
        <div className="rounded-xl border border-line bg-brand-50/40 p-3 text-xs text-ink-soft">
          No checklist has been configured for <strong>{assetClass}</strong>. You can add one in Paperwork &amp; safety →
          Inspection checklists. Standard checks below still apply.
        </div>
      );
    }
    return (
      <div className="rounded-xl border border-line bg-brand-50/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-ink">Checks for {activeTemplate?.name || assetClass}</div>
            <div className="text-xs text-ink-mute">
              These come from your asset-class checklist. Required items must be completed before saving.
            </div>
          </div>
          <Badge tone="neutral">{templateItems.length} item(s)</Badge>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {templateItems.map((item: any) => {
            const key = String(item.key || item.label || '');
            if (!key) return null;
            const value = values[key];
            if (item.type === 'boolean') {
              return (
                <label key={key} className="flex items-start gap-2 rounded-lg border border-line bg-surface p-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={Boolean(value)}
                    onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.checked }))}
                  />
                  <span>
                    {item.label || key}
                    {item.required && <span className="ml-1 text-danger">*</span>}
                  </span>
                </label>
              );
            }
            if (item.type === 'number') {
              return (
                <label key={key} className="text-xs font-semibold text-ink-soft">
                  {item.label || key}
                  {item.required && <span className="ml-1 text-danger">*</span>}
                  <Input
                    type="number"
                    value={value ?? ''}
                    onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                    className="mt-1 bg-surface"
                  />
                </label>
              );
            }
            if (Array.isArray(item.options) && item.options.length) {
              return (
                <label key={key} className="text-xs font-semibold text-ink-soft">
                  {item.label || key}
                  {item.required && <span className="ml-1 text-danger">*</span>}
                  <select
                    value={String(value ?? '')}
                    onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                    className="mt-1 h-10 w-full rounded-md border border-line bg-surface px-3 text-sm"
                  >
                    <option value="">Choose…</option>
                    {item.options.map((option: any) => (
                      <option key={String(option)} value={String(option)}>
                        {String(option)}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
            return (
              <label key={key} className="text-xs font-semibold text-ink-soft">
                {item.label || key}
                {item.required && <span className="ml-1 text-danger">*</span>}
                <Input
                  value={String(value ?? '')}
                  onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                  className="mt-1 bg-surface"
                />
              </label>
            );
          })}
        </div>
      </div>
    );
  };

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;

  // Filtered List for Master Table View
  const filteredBookings = bookingsList.filter((b) => {
    // Cancelled, refunded and no-show bookings never reach a handover.
    if (['Cancelled', 'Refunded', 'No Show'].includes(String(b.status))) return false;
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

  const isPickupQrDone = Boolean(
    selectedBooking?.pickupHandover?.qrVerified ||
    selectedBooking?.pickupHandover?.qrVerifiedAt ||
    (selectedBooking as any)?.qrPickupVerifiedAt ||
    selectedBooking?.pickupHandover?.scannedAt ||
    selectedBooking?.pickupHandover?.status === 'recorded_legacy' ||
    ['Ride Started', 'Ride In Progress', 'Completed'].includes(selectedBooking?.status) ||
    pickupQrVerified
  );

  const isReturnQrDone = Boolean(
    selectedBooking?.returnHandover?.qrVerified ||
    selectedBooking?.returnHandover?.qrVerifiedAt ||
    (selectedBooking as any)?.qrReturnVerifiedAt ||
    selectedBooking?.returnHandover?.scannedAt ||
    selectedBooking?.returnHandover?.status === 'recorded_legacy' ||
    selectedBooking?.status === 'Completed' ||
    returnQrVerified
  );

  // Purpose-bound tokens override the legacy single pass. Each token only works
  // for its own step and is enforced by the server.
  const pickupQrValue = (selectedBooking as any)?.qrPickupToken || '';
  const returnQrValue = (selectedBooking as any)?.qrReturnToken || '';

  const queueHandover = async (
    type: 'pickup' | 'return',
    payload: QueuedInspection['payload'],
    draft: Record<string, any>,
    successMessage = 'Saved on this device. It will sync when the connection returns.',
  ): Promise<boolean> => {
    if (!selectedBooking) return false;
    try {
      const active = resolveActiveScope();
      const convertedPhotos = await Promise.all(
        (payload.photoDataUrls || []).map((dataUrl) => mediaUrlToBlob(dataUrl)),
      );
      const photoBlobs = [...(payload.photoBlobs || []), ...convertedPhotos];
      const videoBlob = payload.videoBlob
        ? payload.videoBlob
        : payload.videoDataUrl
          ? await mediaUrlToBlob(payload.videoDataUrl)
          : undefined;

      // Drafts are stored as bytes too. Photos and video never re-enter
      // IndexedDB as base64 after this point. Already-uploaded evidence stays
      // as a file reference so a later edit cannot upload it twice.
      const storedPhotos: Array<Blob | string> = [
        ...(payload.photoRefs || []).filter(Boolean),
        ...convertedPhotos,
      ];
      const storedVideo = payload.videoRef
        ? ({ ref: payload.videoRef } as const)
        : videoBlob
          ? { blob: videoBlob, mime: videoBlob.type || 'video/webm' }
          : null;
      await saveHandoverMedia(`wh-handover-${type}-${selectedBooking._id}`, {
        ...draft,
        photos: storedPhotos,
        hasVideo: Boolean(storedVideo),
        videoUrl: undefined,
      });
      if (storedVideo) {
        await saveHandoverMedia(`wh-handover-${type}-video-${selectedBooking._id}`, storedVideo);
      } else {
        await clearHandoverMedia(`wh-handover-${type}-video-${selectedBooking._id}`);
      }

      await queueInspection({
        companyId: selectedBooking.companyId || active.companyId,
        userId: user?._id || active.userId,
        bookingId: selectedBooking._id,
        bookingNumber: selectedBooking.bookingNumber,
        type,
        payload: {
          ...payload,
          photoBlobs,
          videoBlob,
          photoDataUrls: [],
          videoDataUrl: undefined,
        },
      });
      await refreshQueueState();
      toast(successMessage, 'ok');
      return true;
    } catch (err: any) {
      toast(
        err?.message ||
          'This device could not store the handover. Check available storage and try again.',
        'danger',
      );
      return false;
    }
  };

  const handleSavePickup = async () => {
    if (!selectedBooking) return;
    if (!can('inspection.manage')) {
      toast('You do not have permission to save handover inspections.', 'danger');
      return;
    }
    const existingPickup = selectedBooking.pickupHandover;
    if (
      existingPickup?.status === 'submitted' ||
      existingPickup?.status === 'approved' ||
      existingPickup?.status === 'recorded_legacy'
    ) {
      toast('This pickup is already recorded. It must be approved or corrected before it can be replaced.', 'danger');
      return;
    }
    setPickupError(null);
    const meter = Number(pickupOdo);
    if (!String(pickupOdo).trim() || !Number.isFinite(meter)) {
      setPickupError(`Enter the starting ${meterLabel} before submitting.`);
      return;
    }
    if (pickupFuel !== '' && (Number(pickupFuel) < 0 || Number(pickupFuel) > 100)) {
      setPickupError('Fuel or charge level must be between 0 and 100.');
      return;
    }

    // Values required by this asset class's checklist (configured in
    // Paperwork & safety → Inspection checklists).
    const checklistValues: Record<string, any> = { ...pickupChecklist };
    const hasKey = (key: string) => templateItems.some((item) => String(item.key) === key);
    if (hasKey('odometerKm')) checklistValues.odometerKm = meter;
    if (hasKey('meterReading')) checklistValues.meterReading = meter;
    if (hasKey('fuelLevelPct') && pickupFuel !== '') checklistValues.fuelLevelPct = Number(pickupFuel);
    const missing = templateItems
      .filter(
        (item) =>
          item.required &&
          (checklistValues[item.key] === undefined ||
            checklistValues[item.key] === '' ||
            checklistValues[item.key] === false),
      )
      .map((item) => item.label || item.key);
    if (missing.length) {
      setPickupError(`Still needed for this asset type: ${missing.join(', ')}`);
      return;
    }

    const scannedAt = new Date().toISOString();
    const basePayload: QueuedInspection['payload'] = {
      checklist: checklistValues,
      odometer: meterUnit === 'km' ? meter : undefined,
      fuelLevel: pickupFuel === '' ? undefined : Number(pickupFuel),
      meterReading: meter,
      meterUnit,
      notes: pickupNotes,
      photoRefs: pickupPhotos.filter((photo) => photo && !isLocalMediaUrl(photo)),
      photoDataUrls: pickupPhotos.filter((photo) => isLocalMediaUrl(photo)),
      videoRef: pickupVideo && !isLocalMediaUrl(pickupVideo) ? pickupVideo : undefined,
      videoDataUrl: isLocalMediaUrl(pickupVideo) ? pickupVideo : undefined,
      qrVerifiedAt: pickupQrVerified ? scannedAt : undefined,
      qrPurpose: 'pickup',
      scannedAt,
    };
    const localDraft = {
      odometer: basePayload.odometer,
      meterReading: meter,
      meterUnit,
      fuelLevel: basePayload.fuelLevel,
      notes: pickupNotes,
      photos: pickupPhotos,
      videoUrl: pickupVideo,
      checklist: pickupChecklist,
      draft: true,
      updatedAt: scannedAt,
    };

    // No connection: store the complete handover, including media, on this
    // device. The global sync bridge sends it when the network returns.
    if (!online) {
      await queueHandover('pickup', basePayload, localDraft);
      return;
    }

    const controller = new AbortController();
    uploadControllers.current.pickup = controller;
    if (pickupPhotos.some(isLocalMediaUrl) || isLocalMediaUrl(pickupVideo)) {
      setActiveUpload('pickup');
    }

    let pickupVideoRef = basePayload.videoRef;
    if (basePayload.videoDataUrl) {
      try {
        setPickupUpload((prev) => ({ ...prev, video: 0 }));
        const blob = await mediaUrlToBlob(basePayload.videoDataUrl);
        const ext = blob.type.includes('webm') ? 'webm' : blob.type.includes('quicktime') ? 'mov' : 'mp4';
        const uploaded = await uploadInspectionVideoBlob(
          blob,
          `pickup-${selectedBooking._id}-${Date.now()}.${ext}`,
          (percent) => setPickupUpload((prev) => ({ ...prev, video: percent })),
          controller.signal,
        );
        if (!uploaded?.fileRef) throw new Error('The video upload did not return a stored file reference.');
        pickupVideoRef = uploaded.fileRef;
      } catch (err: any) {
        setPickupUpload((prev) => ({ ...prev, video: null }));
        if (isAbortError(err) || isTransientUploadError(err)) {
          finishUpload('pickup');
          await queueHandover(
            'pickup',
            basePayload,
            localDraft,
            isAbortError(err)
              ? 'Upload canceled. The handover is saved on this device.'
              : undefined,
          );
          return;
        }
        finishUpload('pickup');
        toast(err?.message || 'The video could not be uploaded. Please retry.', 'danger');
        return;
      }
    }

    const photoRefs: string[] = [];
    for (let index = 0; index < pickupPhotos.length; index += 1) {
      const photo = pickupPhotos[index];
      if (!photo) continue;
      if (!isLocalMediaUrl(photo)) {
        photoRefs.push(photo);
        continue;
      }
      try {
        setPickupUpload((prev) => ({ ...prev, photos: { ...prev.photos, [index]: 0 } }));
        const blob = await mediaUrlToBlob(photo);
        const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
        const uploaded = await uploadInspectionPhotoBlob(
          blob,
          `pickup-photo-${selectedBooking._id}-${index}-${Date.now()}.${ext}`,
          (percent) =>
            setPickupUpload((prev) => ({
              ...prev,
              photos: { ...prev.photos, [index]: percent },
            })),
          controller.signal,
        );
        if (!uploaded?.fileRef) throw new Error('A photo upload did not return a stored file reference.');
        photoRefs.push(uploaded.fileRef);
      } catch (err: any) {
        setPickupUpload((prev) => ({
          ...prev,
          photos: { ...prev.photos, [index]: null },
        }));
        if (isAbortError(err) || isTransientUploadError(err)) {
          const remaining = pickupPhotos.slice(index).filter((candidate) => isLocalMediaUrl(candidate));
          finishUpload('pickup');
          await queueHandover(
            'pickup',
            {
              ...basePayload,
              photoRefs,
              photoDataUrls: remaining,
              videoRef: pickupVideoRef,
              videoDataUrl: undefined,
            },
            localDraft,
            isAbortError(err)
              ? 'Upload canceled. Already-uploaded photos were kept and the rest are saved on this device.'
              : undefined,
          );
          return;
        }
        finishUpload('pickup');
        toast(err?.message || 'A photo could not be uploaded. Please retry.', 'danger');
        return;
      }
    }
    finishUpload('pickup');

    const handoverData: Record<string, any> = {
      ...checklistValues,
      odometer: basePayload.odometer,
      fuelLevel: basePayload.fuelLevel,
      meterReading: meter,
      meterUnit,
      notes: pickupNotes,
      videoRef: pickupVideoRef,
      photoRefs,
      qrVerifiedAt: basePayload.qrVerifiedAt,
      qrPurpose: 'pickup',
      scannedAt,
    };

    try {
      await mutation.mutateAsync({
        bookingId: selectedBooking._id,
        type: 'pickup',
        companyId: selectedBooking.companyId || user?.companyId,
        handoverData,
      });
    } catch (err: any) {
      if (isTransientUploadError(err)) {
        await queueHandover(
          'pickup',
          {
            ...basePayload,
            photoRefs,
            photoDataUrls: [],
            videoRef: pickupVideoRef,
            videoDataUrl: undefined,
          },
          localDraft,
        );
        return;
      }
      // onError already explains validation failures; stay on this step so
      // nothing is lost.
      return;
    }

    setPickupUpload({ video: null, photos: {} });
    setDraftRestored((prev) => ({ ...prev, pickup: false }));
    await clearHandoverMedia(`wh-handover-pickup-${selectedBooking._id}`);
    await clearHandoverMedia(`wh-handover-pickup-video-${selectedBooking._id}`);
    await removeQueuedInspectionForBooking(selectedBooking._id, 'pickup', {
      companyId: selectedBooking.companyId || resolveActiveScope().companyId,
      userId: user?._id || resolveActiveScope().userId,
    });
    await refreshQueueState();

    emitHandoverRealtimeEvent({
      type: 'PICKUP_SAVED',
      bookingId: selectedBooking._id,
      bookingNumber: selectedBooking.bookingNumber,
      senderRole: 'admin',
      timestamp: new Date().toISOString(),
    });

    toast('Pickup inspection submitted. It becomes effective after approval.', 'ok');
  };

  const handleSaveReturn = async () => {
    if (!selectedBooking) return;
    if (!can('inspection.manage')) {
      toast('You do not have permission to save handover inspections.', 'danger');
      return;
    }
    const existingReturn = selectedBooking.returnHandover;
    if (
      existingReturn?.status === 'submitted' ||
      existingReturn?.status === 'approved' ||
      existingReturn?.status === 'recorded_legacy'
    ) {
      toast('This return is already recorded and does not need to be submitted again.', 'danger');
      return;
    }
    setReturnError(null);
    const meter = Number(returnOdo);
    if (!String(returnOdo).trim() || !Number.isFinite(meter)) {
      setReturnError(`Enter the ending ${meterLabel} before submitting.`);
      return;
    }
    if (pickupOdo !== '' && meter < Number(pickupOdo)) {
      setReturnError('The ending reading cannot be lower than the starting reading.');
      return;
    }
    if (returnFuel !== '' && (Number(returnFuel) < 0 || Number(returnFuel) > 100)) {
      setReturnError('Fuel or charge level must be between 0 and 100.');
      return;
    }

    const checklistValues: Record<string, any> = { ...returnChecklist };
    const hasKey = (key: string) => templateItems.some((item) => String(item.key) === key);
    if (hasKey('odometerKm')) checklistValues.odometerKm = meter;
    if (hasKey('meterReading')) checklistValues.meterReading = meter;
    if (hasKey('fuelLevelPct') && returnFuel !== '') checklistValues.fuelLevelPct = Number(returnFuel);
    const missing = templateItems
      .filter(
        (item) =>
          item.required &&
          (checklistValues[item.key] === undefined ||
            checklistValues[item.key] === '' ||
            checklistValues[item.key] === false),
      )
      .map((item) => item.label || item.key);
    if (missing.length) {
      setReturnError(`Still needed for this asset type: ${missing.join(', ')}`);
      return;
    }

    const scannedAt = new Date().toISOString();
    const basePayload: QueuedInspection['payload'] = {
      checklist: checklistValues,
      odometer: meterUnit === 'km' ? meter : undefined,
      fuelLevel: returnFuel === '' ? undefined : Number(returnFuel),
      meterReading: meter,
      meterUnit,
      notes: returnNotes,
      photoRefs: returnPhotos.filter((photo) => photo && !isLocalMediaUrl(photo)),
      photoDataUrls: returnPhotos.filter((photo) => isLocalMediaUrl(photo)),
      videoRef: returnVideo && !isLocalMediaUrl(returnVideo) ? returnVideo : undefined,
      videoDataUrl: isLocalMediaUrl(returnVideo) ? returnVideo : undefined,
      qrVerifiedAt: returnQrVerified ? scannedAt : undefined,
      qrPurpose: 'return',
      scannedAt,
    };
    const localDraft = {
      odometer: basePayload.odometer,
      meterReading: meter,
      meterUnit,
      fuelLevel: basePayload.fuelLevel,
      notes: returnNotes,
      photos: returnPhotos,
      videoUrl: returnVideo,
      checklist: returnChecklist,
      draft: true,
      updatedAt: scannedAt,
    };

    if (!online) {
      await queueHandover('return', basePayload, localDraft);
      return;
    }

    const controller = new AbortController();
    uploadControllers.current.return = controller;
    if (returnPhotos.some(isLocalMediaUrl) || isLocalMediaUrl(returnVideo)) {
      setActiveUpload('return');
    }

    let returnVideoRef = basePayload.videoRef;
    if (basePayload.videoDataUrl) {
      try {
        setReturnUpload((prev) => ({ ...prev, video: 0 }));
        const blob = await mediaUrlToBlob(basePayload.videoDataUrl);
        const ext = blob.type.includes('webm') ? 'webm' : blob.type.includes('quicktime') ? 'mov' : 'mp4';
        const uploaded = await uploadInspectionVideoBlob(
          blob,
          `return-${selectedBooking._id}-${Date.now()}.${ext}`,
          (percent) => setReturnUpload((prev) => ({ ...prev, video: percent })),
          controller.signal,
        );
        if (!uploaded?.fileRef) throw new Error('The video upload did not return a stored file reference.');
        returnVideoRef = uploaded.fileRef;
      } catch (err: any) {
        setReturnUpload((prev) => ({ ...prev, video: null }));
        if (isAbortError(err) || isTransientUploadError(err)) {
          finishUpload('return');
          await queueHandover(
            'return',
            basePayload,
            localDraft,
            isAbortError(err)
              ? 'Upload canceled. The handover is saved on this device.'
              : undefined,
          );
          return;
        }
        finishUpload('return');
        toast(err?.message || 'The video could not be uploaded. Please retry.', 'danger');
        return;
      }
    }

    const photoRefs: string[] = [];
    for (let index = 0; index < returnPhotos.length; index += 1) {
      const photo = returnPhotos[index];
      if (!photo) continue;
      if (!isLocalMediaUrl(photo)) {
        photoRefs.push(photo);
        continue;
      }
      try {
        setReturnUpload((prev) => ({ ...prev, photos: { ...prev.photos, [index]: 0 } }));
        const blob = await mediaUrlToBlob(photo);
        const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
        const uploaded = await uploadInspectionPhotoBlob(
          blob,
          `return-photo-${selectedBooking._id}-${index}-${Date.now()}.${ext}`,
          (percent) =>
            setReturnUpload((prev) => ({
              ...prev,
              photos: { ...prev.photos, [index]: percent },
            })),
          controller.signal,
        );
        if (!uploaded?.fileRef) throw new Error('A photo upload did not return a stored file reference.');
        photoRefs.push(uploaded.fileRef);
      } catch (err: any) {
        setReturnUpload((prev) => ({
          ...prev,
          photos: { ...prev.photos, [index]: null },
        }));
        if (isAbortError(err) || isTransientUploadError(err)) {
          const remaining = returnPhotos.slice(index).filter((candidate) => isLocalMediaUrl(candidate));
          finishUpload('return');
          await queueHandover(
            'return',
            {
              ...basePayload,
              photoRefs,
              photoDataUrls: remaining,
              videoRef: returnVideoRef,
              videoDataUrl: undefined,
            },
            localDraft,
            isAbortError(err)
              ? 'Upload canceled. Already-uploaded photos were kept and the rest are saved on this device.'
              : undefined,
          );
          return;
        }
        finishUpload('return');
        toast(err?.message || 'A photo could not be uploaded. Please retry.', 'danger');
        return;
      }
    }
    finishUpload('return');

    const handoverData: Record<string, any> = {
      ...checklistValues,
      odometer: basePayload.odometer,
      fuelLevel: basePayload.fuelLevel,
      meterReading: meter,
      meterUnit,
      notes: returnNotes,
      videoRef: returnVideoRef,
      photoRefs,
      qrVerifiedAt: basePayload.qrVerifiedAt,
      qrPurpose: 'return',
      scannedAt,
    };

    try {
      await mutation.mutateAsync({
        bookingId: selectedBooking._id,
        type: 'return',
        companyId: selectedBooking.companyId || user?.companyId,
        handoverData,
      });
    } catch (err: any) {
      if (isTransientUploadError(err)) {
        await queueHandover(
          'return',
          {
            ...basePayload,
            photoRefs,
            photoDataUrls: [],
            videoRef: returnVideoRef,
            videoDataUrl: undefined,
          },
          localDraft,
        );
        return;
      }
      return;
    }

    setReturnUpload({ video: null, photos: {} });
    setDraftRestored((prev) => ({ ...prev, return: false }));
    await clearHandoverMedia(`wh-handover-return-${selectedBooking._id}`);
    await clearHandoverMedia(`wh-handover-return-video-${selectedBooking._id}`);
    await removeQueuedInspectionForBooking(selectedBooking._id, 'return', {
      companyId: selectedBooking.companyId || resolveActiveScope().companyId,
      userId: user?._id || resolveActiveScope().userId,
    });
    await refreshQueueState();

    emitHandoverRealtimeEvent({
      type: 'RETURN_VERIFIED',
      bookingId: selectedBooking._id,
      bookingNumber: selectedBooking.bookingNumber,
      senderRole: 'admin',
      timestamp: new Date().toISOString(),
    });

    toast('Return inspection submitted. The booking closes after approval.', 'ok');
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

    const cached = cachedKycMap[b._id] || cachedKycMap[b.bookingNumber];

    let savedBookingKyc: any = null;
    try {
      const byId = localStorage.getItem(`wh-booking-kyc-${b._id}`);
      const byNum = localStorage.getItem(`wh-booking-kyc-${b.bookingNumber}`);
      if (byId) savedBookingKyc = JSON.parse(byId);
      else if (byNum) savedBookingKyc = JSON.parse(byNum);
    } catch {
      /* ignore */
    }

    let savedProfileKyc: any = null;
    try {
      const phone = b.customerPhone || b.customer?.phone || b.phone;
      if (phone) {
        const cleanPhone = phone.replace(/[^\d+]/g, '');
        const digitsOnly = phone.replace(/\D/g, '');
        const last10 = digitsOnly.length >= 7 ? digitsOnly.slice(-10) : '';
        const profRaw =
          localStorage.getItem(`wh-profile-${phone}`) ||
          localStorage.getItem(`wh-profile-${cleanPhone}`) ||
          (last10 ? localStorage.getItem(`wh-profile-${last10}`) : null);
        if (profRaw) {
          const parsed = JSON.parse(profRaw);
          savedProfileKyc = {
            panUrl: parsed.savedPanFront || parsed.savedPan || parsed.panUrl,
            panBackUrl: parsed.savedPanBack || parsed.panBackUrl,
            aadhaarFrontUrl: parsed.savedAadhaarFront || parsed.aadhaarFrontUrl,
            aadhaarBackUrl: parsed.savedAadhaarBack || parsed.aadhaarBackUrl,
            customerPhotoUrl: parsed.savedCustomerPhoto || parsed.customerPhotoUrl,
            aadhaarNumber: parsed.aadhaarNumber,
            panNumber: parsed.panNumber,
            verifiedAt: parsed.verifiedAt || new Date().toISOString(),
          };
        }
      }
    } catch {
      /* ignore */
    }

    // Helper: only accept real renderable image URLs (data:image or http or /uploads)
    const isImg = (v: any) => v && typeof v === 'string' && (v.startsWith('data:image') || v.startsWith('http') || v.startsWith('/uploads') || v.startsWith('/api/v1/media/'));

    const panUrl = isImg(cached?.panUrl || cached?.panFrontUrl)
      ? (cached.panUrl || cached.panFrontUrl)
      : isImg(savedBookingKyc?.panUrl || savedBookingKyc?.panFrontUrl)
      ? (savedBookingKyc.panUrl || savedBookingKyc.panFrontUrl)
      : isImg(savedProfileKyc?.panUrl || savedProfileKyc?.panFrontUrl)
      ? (savedProfileKyc.panUrl || savedProfileKyc.panFrontUrl)
      : isImg(customerKyc?.panUrl || customerKyc?.panFrontUrl)
      ? (customerKyc.panUrl || customerKyc.panFrontUrl)
      : isImg(rawKyc?.panUrl || rawKyc?.panFrontUrl)
      ? (rawKyc.panUrl || rawKyc.panFrontUrl)
      : '';

    const panBackUrl = isImg(cached?.panBackUrl)
      ? cached.panBackUrl
      : isImg(savedBookingKyc?.panBackUrl)
      ? savedBookingKyc.panBackUrl
      : isImg(savedProfileKyc?.panBackUrl)
      ? savedProfileKyc.panBackUrl
      : isImg(customerKyc?.panBackUrl)
      ? customerKyc.panBackUrl
      : isImg(rawKyc?.panBackUrl)
      ? rawKyc.panBackUrl
      : '';

    const aadhaarFrontUrl = isImg(cached?.aadhaarFrontUrl)
      ? cached.aadhaarFrontUrl
      : isImg(savedBookingKyc?.aadhaarFrontUrl)
      ? savedBookingKyc.aadhaarFrontUrl
      : isImg(savedProfileKyc?.aadhaarFrontUrl)
      ? savedProfileKyc.aadhaarFrontUrl
      : isImg(customerKyc?.aadhaarFrontUrl)
      ? customerKyc.aadhaarFrontUrl
      : isImg(rawKyc?.aadhaarFrontUrl)
      ? rawKyc.aadhaarFrontUrl
      : '';

    const aadhaarBackUrl = isImg(cached?.aadhaarBackUrl)
      ? cached.aadhaarBackUrl
      : isImg(savedBookingKyc?.aadhaarBackUrl)
      ? savedBookingKyc.aadhaarBackUrl
      : isImg(savedProfileKyc?.aadhaarBackUrl)
      ? savedProfileKyc.aadhaarBackUrl
      : isImg(customerKyc?.aadhaarBackUrl)
      ? customerKyc.aadhaarBackUrl
      : isImg(rawKyc?.aadhaarBackUrl)
      ? rawKyc.aadhaarBackUrl
      : '';

    const customerPhotoUrl = isImg(cached?.customerPhotoUrl)
      ? cached.customerPhotoUrl
      : isImg(savedBookingKyc?.customerPhotoUrl)
      ? savedBookingKyc.customerPhotoUrl
      : isImg(savedProfileKyc?.customerPhotoUrl)
      ? savedProfileKyc.customerPhotoUrl
      : isImg(customerKyc?.customerPhotoUrl)
      ? customerKyc.customerPhotoUrl
      : isImg(rawKyc?.customerPhotoUrl)
      ? rawKyc.customerPhotoUrl
      : '';

    const aadhaarNumber = savedProfileKyc?.aadhaarNumber || customerKyc?.aadhaarNumber || rawKyc?.aadhaarNumber || '';
    const panNumber = savedProfileKyc?.panNumber || customerKyc?.panNumber || rawKyc?.panNumber || '';

    // Complete KYC: PAN (front), Aadhaar Front, Aadhaar Back, and Customer Photo are strictly required
    const hasPan = Boolean(panUrl || panBackUrl);
    const hasAadhaarFront = Boolean(aadhaarFrontUrl);
    const hasAadhaarBack = Boolean(aadhaarBackUrl);
    const hasPhoto = Boolean(customerPhotoUrl);

    const isComplete = Boolean(hasPan && hasAadhaarFront && hasAadhaarBack && hasPhoto);

    const kycStatus =
      cached?.status || savedBookingKyc?.status || savedProfileKyc?.status || customerKyc?.status || rawKyc?.status || 'pending';
    const hasVerified = isComplete && kycStatus === 'verified'
      ? (cached?.verifiedAt || savedBookingKyc?.verifiedAt || savedProfileKyc?.verifiedAt || customerKyc?.verifiedAt || rawKyc?.verifiedAt || null)
      : null;

    return {
      panUrl,
      panBackUrl,
      aadhaarFrontUrl,
      aadhaarBackUrl,
      customerPhotoUrl,
      aadhaarNumber,
      panNumber,
      isComplete,
      status: kycStatus,
      verifiedAt: hasVerified,
    };
  };

  const kyc = getMergedKyc(selectedBooking);
  const kycRecord = (selectedBooking?.kycDocuments || {}) as any;
  const kycInspectionId = kycRecord.inspectionId ? String(kycRecord.inspectionId) : '';
  const kycSubmittedForApproval = Boolean(kycInspectionId && kycRecord.status === 'submitted');
  const price = selectedBooking ? selectedBooking.pricingSnapshot || { total: 0 } : { total: 0 };
  const pay = selectedBooking
    ? selectedBooking.paymentSummary || { paid: 0, balance: Number(price.total || 0) }
    : { paid: 0, balance: 0 };
  const totalAmount = Number(price.total ?? 0);
  const paidAmount = Number(pay.paid ?? 0);
  const balanceAmount = Number(pay.balance ?? 0);

  const pickupHandover = selectedBooking?.pickupHandover;
  const returnHandover = selectedBooking?.returnHandover;
  const pickupApproved = pickupHandover?.status === 'approved';
  const returnApproved = returnHandover?.status === 'approved';
  const pickupRecorded = Boolean(
    pickupHandover &&
      (pickupHandover.completedAt ||
        pickupHandover.inspectedBy ||
        pickupHandover.odometer != null ||
        pickupHandover.status),
  );
  const returnRecorded = Boolean(
    returnHandover &&
      (returnHandover.completedAt ||
        returnHandover.inspectedBy ||
        returnHandover.odometer != null ||
        returnHandover.status),
  );
  const pickupStateText = pickupApproved
    ? 'approved'
    : pickupHandover?.status === 'submitted'
      ? 'waiting for approval'
      : pickupHandover?.status === 'rejected'
        ? 'rejected — correction needed'
        : pickupHandover?.status === 'recorded_legacy'
          ? 'legacy handover recorded'
          : pickupRecorded
            ? 'recorded, no approval'
            : 'not recorded';
  const returnStateText = returnApproved
    ? 'approved'
    : returnHandover?.status === 'submitted'
      ? 'waiting for approval'
      : returnHandover?.status === 'rejected'
        ? 'rejected — correction needed'
        : returnHandover?.status === 'recorded_legacy'
          ? 'legacy handover recorded'
          : returnRecorded
            ? 'recorded, no approval'
            : 'not recorded';
  const pickupReadyForReturn =
    pickupApproved ||
    pickupHandover?.status === 'recorded_legacy' ||
    ['Ride Started', 'Ride In Progress', 'Completed'].includes(String(selectedBooking?.status));
  const canOpenSummary =
    returnApproved ||
    returnHandover?.status === 'recorded_legacy' ||
    selectedBooking?.status === 'Completed';
  const pickupLocked =
    pickupHandover?.status === 'submitted' ||
    pickupHandover?.status === 'approved' ||
    pickupHandover?.status === 'recorded_legacy' ||
    selectedBooking?.status === 'Completed';
  const returnLocked =
    returnHandover?.status === 'submitted' ||
    returnHandover?.status === 'approved' ||
    returnHandover?.status === 'recorded_legacy' ||
    selectedBooking?.status === 'Completed';
  const activePhase: 'pickup' | 'return' | 'close' =
    activeTab === 'returnQr' || activeTab === 'return' ? 'return' : activeTab === 'close' ? 'close' : 'pickup';
  const vehicleName =
    [selectedBooking?.vehicle?.make, selectedBooking?.vehicle?.model].filter(Boolean).join(' ') ||
    assetClassLabel(assetClass);
  const pickupVerifiedAt =
    pickupHandover?.qrVerifiedAt || pickupHandover?.scannedAt || (selectedBooking as any)?.qrPickupVerifiedAt || null;
  const returnVerifiedAt =
    returnHandover?.qrVerifiedAt || returnHandover?.scannedAt || (selectedBooking as any)?.qrReturnVerifiedAt || null;
  const openPhase = (phase: 'pickup' | 'return' | 'close') => {
    if (phase === 'pickup') {
      setActiveTab(kyc.verifiedAt ? (isPickupQrDone ? 'pickup' : 'pickupQr') : 'kyc');
      return;
    }
    if (phase === 'return') {
      setActiveTab(isReturnQrDone ? 'return' : 'returnQr');
      return;
    }
    setActiveTab('close');
  };

  // MODE 1: MASTER TABLE VIEW (When no booking is selected)
  if (!selectedBooking) {
    return (
      <div className="space-y-6 pb-12">
        {/* Page Header */}
        <InfoHeader
          title="Handover and inspection"
          description="Hand over and take back any asset in three steps: pickup, return and close. Checklists follow the asset type."
          help={{
            title: 'Handover and inspection — how it works',
            intro:
              'Every booking has one pickup and one return. Each record is submitted by one team member and approved by another. Readings and checklists follow the asset type, so a crane is never asked for a car odometer.',
            sections: [
              { heading: 'Pickup', body: 'Check the customer documents, verify the pickup pass, then record the starting reading, condition, evidence and asset checklist.' },
              { heading: 'Return', body: 'Verify the return pass at drop-off, then record the ending reading, condition and any damage.' },
              { heading: 'Close', body: 'The handover closes after the return is approved and the balance is settled. The close step shows both approvals, the contract and the payment position.' },
              { heading: 'Approvals', body: 'A submitted record waits for a second team member. The owner can approve their own record only with a written reason, which is stored in the audit history.' },
              { heading: 'Offline', body: 'If the connection drops, readings, photos and video stay on this device as binary drafts. The handover is saved in a queue and syncs automatically when the connection returns. An in-progress media upload can be canceled without losing the draft.' },
              { heading: 'Asset types', body: 'Checklists come from Paperwork & safety → Inspection checklists. Add a checklist for each type you own; types you do not own do not need one.' },
            ],
          }}
          actions={
            <div className="flex items-center gap-2">
              <span className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-ink-soft">
                Branch: {activeBranchName}
              </span>
              <Input
                type="text"
                placeholder="Search booking, customer or route"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-surface text-sm sm:w-72"
              />
            </div>
          }
        />

        {selectedBooking && (
          <>
            <DoorstepPanel booking={selectedBooking} />
            <DamageClaimPanel
              bookingId={selectedBooking._id}
              bookingNumber={selectedBooking.bookingNumber}
            />
          </>
        )}

        {/* Device and sync state */}
        {(!online || queuedTotal > 0) && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col gap-3 rounded-xl border border-warn/30 bg-warn/5 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <StatusPill tone="warn" dot>
                {online ? 'Saved on this device' : 'Offline'}
              </StatusPill>
              <p className="mt-1 text-xs text-ink-soft">
                {queuedTotal > 0
                  ? `${queuedTotal} handover${queuedTotal === 1 ? '' : 's'} saved on this device ${queuedTotal === 1 ? 'is' : 'are'} waiting to sync.`
                  : 'Handovers and media stay on this device until the connection returns.'}
              </p>
            </div>
            {queuedTotal > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to="/admin/offline-queue"
                  className="inline-flex min-h-9 items-center rounded-md px-2 text-xs font-semibold text-brand-700 hover:underline"
                >
                  Manage
                </Link>
                <Button size="sm" variant="secondary" loading={syncing} disabled={!online} onClick={() => void syncQueued()}>
                  Sync now
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Stage filter */}
        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-2 text-xs font-semibold">
          {[
            { key: 'all', label: 'All handovers' },
            { key: 'pickup', label: 'Pickup pending' },
            { key: 'return', label: 'Return pending' },
            { key: 'completed', label: 'Completed' },
          ].map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilterStage(f.key as any)}
              className={`rounded-lg px-3 py-1.5 transition ${
                filterStage === f.key
                  ? 'bg-brand-600 text-white'
                  : 'bg-brand-50 text-ink-soft hover:bg-brand-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Handover table */}
        <Card className="overflow-hidden !p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-brand-50/50 p-4">
            <span className="text-xs font-bold uppercase tracking-wider text-ink-soft">
              Handovers ({filteredBookings.length})
            </span>
            <span className="text-[11px] text-ink-mute">Open a row to record or review its handover.</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-line bg-surface text-[10px] font-bold uppercase tracking-wider text-ink-mute">
                  <th className="p-4">Booking</th>
                  <th className="p-4">Customer</th>
                  <th className="p-4">Asset</th>
                  <th className="p-4">KYC</th>
                  <th className="p-4">Handover stage</th>
                  <th className="p-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-ink-mute font-medium">
                      No handovers match these filters.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map((b) => {
                    const rowKyc = getMergedKyc(b);
                    const isReturn = b.status === 'Ride Started' || b.status === 'Ride In Progress';
                    const isDone = b.status === 'Completed';
                    const kycDone = Boolean(rowKyc.verifiedAt);

                    return (
                      <tr
                        key={b._id}
                        onClick={() => navigate(`/admin/handover/${b._id}`)}
                        className="cursor-pointer transition-colors hover:bg-brand-50/40"
                      >
                        <td className="p-4">
                          <div className="font-mono text-xs font-bold text-ink">#{b.bookingNumber}</div>
                          <div className="mt-0.5 text-[11px] text-ink-mute">{fmtDateTime(b.scheduledAt)}</div>
                        </td>
                        <td className="p-4">
                          <div className="text-sm font-semibold text-ink">
                            {b.customer?.name || b.customerName || 'Customer'}
                          </div>
                          <div className="text-[11px] text-ink-mute">
                            {b.customer?.phone || b.customerPhone || 'No phone on record'}
                          </div>
                        </td>
                        <td className="p-4">
                          <div className="text-sm font-semibold text-ink">
                            {[b.vehicle?.make, b.vehicle?.model].filter(Boolean).join(' ') ||
                              assetClassLabel(b.vehicle?.assetClass || b.assetClass)}
                          </div>
                          <div className="text-[11px] text-ink-mute">
                            {b.vehicle?.registrationNumber || 'No plate'} ·{' '}
                            {b.withDriver === false ? 'Self-drive' : 'With driver'}
                          </div>
                        </td>
                        <td className="p-4">
                          <StatusPill tone={kycDone ? 'ok' : rowKyc.isComplete ? 'warn' : 'neutral'} dot>
                            {kycDone ? 'Verified' : rowKyc.isComplete ? 'Waiting for approval' : 'Not uploaded'}
                          </StatusPill>
                        </td>
                        <td className="p-4">
                          <StatusPill
                            tone={
                              isDone
                                ? 'ok'
                                : isReturn
                                  ? 'info'
                                  : b.pickupHandover?.status === 'recorded_legacy'
                                    ? 'neutral'
                                    : 'warn'
                            }
                            dot
                          >
                            {isDone
                              ? 'Completed'
                              : isReturn
                                ? 'Return pending'
                                : b.pickupHandover?.status === 'recorded_legacy'
                                  ? 'Pickup recorded (legacy)'
                                  : b.pickupHandover?.status === 'submitted'
                                    ? 'Pickup approval pending'
                                    : 'Pickup pending'}
                          </StatusPill>
                        </td>
                        <td className="p-4 text-right">
                          <Button
                            size="sm"
                            variant={isDone ? 'secondary' : 'primary'}
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate(`/admin/handover/${b._id}`);
                            }}
                          >
                            {isDone ? 'View handover' : isReturn ? 'Continue return' : 'Start pickup'}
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
      {/* Booking header */}
      <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-start gap-3">
          <Button size="sm" variant="secondary" onClick={() => navigate('/admin/handover')}>
            Back to handover list
          </Button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold text-ink">Booking {selectedBooking.bookingNumber}</h1>
              <StatusBadge status={selectedBooking.status} />
            </div>
            <p className="mt-0.5 text-xs text-ink-mute">
              Handover workspace · {fmtDateTime(selectedBooking.scheduledAt)}
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
          Switch booking
          <select
            value={selectedBooking._id}
            onChange={(e) => navigate(`/admin/handover/${e.target.value}`)}
            className="h-9 rounded-md border border-line bg-surface px-2 text-xs font-semibold text-ink"
          >
            {bookingsList.map((b) => (
              <option key={b._id} value={b._id}>
                #{b.bookingNumber} ({b.status})
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Asset profile */}
      <Card className="overflow-hidden !p-0">
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Asset</div>
            <div className="mt-1 text-sm font-bold text-ink">{vehicleName}</div>
            <div className="text-xs text-ink-soft">
              {selectedBooking.vehicle?.registrationNumber || 'No plate on record'} ·{' '}
              {assetClassLabel(selectedBooking.vehicle?.assetClass || assetClass)}
            </div>
            <div className="text-[11px] text-ink-mute">Reads in {meterUnit === 'hours' ? 'engine hours' : 'kilometres'}</div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Customer</div>
            <div className="mt-1 text-sm font-bold text-ink">
              {selectedBooking.customer?.name || selectedBooking.customerName || 'Customer'}
            </div>
            <div className="text-xs text-ink-soft">
              {selectedBooking.customer?.phone || selectedBooking.customerPhone || 'No phone on record'}
            </div>
            <div className="text-[11px] text-ink-mute">
              {selectedBooking.withDriver === false ? 'Self-drive' : 'With driver'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Period</div>
            <div className="mt-1 text-sm font-semibold text-ink">{fmtDateTime(selectedBooking.scheduledAt)}</div>
            <div className="text-xs text-ink-soft">
              to {trip.returnAt ? fmtDateTime(trip.returnAt) : 'return time not set'}
            </div>
            <div className="text-[11px] text-ink-mute">
              {trip.pickup || 'Pickup not set'} → {trip.drop || 'Drop-off not set'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Total and balance</div>
            <div className="mt-1 text-sm font-bold text-ink">{inr(totalAmount)}</div>
            <div className={balanceAmount > 0 ? 'text-xs font-semibold text-warn' : 'text-xs font-semibold text-ok'}>
              {balanceAmount > 0 ? `${inr(balanceAmount)} still due` : 'Fully settled'}
            </div>
            <div className="text-[11px] text-ink-mute">Paid so far {inr(paidAmount)}</div>
            {paidAmount > totalAmount + 0.009 && (
              <div className="text-[11px] font-semibold text-warn">
                More has been recorded than the booking total — review the ledger
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line bg-brand-50/50 px-5 py-3">
          <StatusPill tone={kyc.verifiedAt ? 'ok' : kyc.isComplete ? 'warn' : 'neutral'} dot>
            {kyc.verifiedAt ? 'KYC verified' : kyc.isComplete ? 'KYC waiting for approval' : 'KYC not uploaded'}
          </StatusPill>
          <StatusPill
            tone={pickupApproved ? 'ok' : pickupHandover?.status === 'submitted' ? 'warn' : pickupHandover?.status === 'rejected' ? 'danger' : 'neutral'}
            dot
          >
            Pickup {pickupStateText}
          </StatusPill>
          <StatusPill
            tone={returnApproved ? 'ok' : returnHandover?.status === 'submitted' ? 'warn' : returnHandover?.status === 'rejected' ? 'danger' : 'neutral'}
            dot
          >
            Return {returnStateText}
          </StatusPill>
          <Link
            to={`/admin/contracts?contract=${selectedBooking._id}`}
            className="ml-auto text-xs font-semibold text-brand-700 underline-offset-2 hover:underline"
          >
            Open contract
          </Link>
        </div>
      </Card>

      {/* Device and sync state */}
      {(!online || queuedForBooking.length > 0) && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3 rounded-xl border border-warn/30 bg-warn/5 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <StatusPill tone="warn" dot>
              {online ? 'Saved on this device' : 'Offline'}
            </StatusPill>
            <div className="text-xs text-ink-soft">
              {queuedForBooking.length > 0
                ? `${queuedForBooking.length} handover${queuedForBooking.length === 1 ? '' : 's'} for this booking ${queuedForBooking.length === 1 ? 'is' : 'are'} saved on this device and will sync when online.`
                : 'Your readings, photos and video stay on this device. Nothing is lost while the connection is down.'}
              {queuedForBooking[0]?.lastError && (
                <div className="mt-1 font-semibold text-danger">
                  Last sync problem: {queuedForBooking[0].lastError}
                </div>
              )}
            </div>
          </div>
          {queuedForBooking.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/admin/offline-queue"
                className="inline-flex min-h-9 items-center rounded-md px-2 text-xs font-semibold text-brand-700 hover:underline"
              >
                Manage
              </Link>
              <Button
                size="sm"
                variant="secondary"
                loading={syncing}
                disabled={!online}
                onClick={() => void syncQueued()}
              >
                Sync now
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Handover approval (maker-checker) */}
      {(['pickup', 'return'] as const).map((type) => {
        const handover = type === 'pickup' ? selectedBooking.pickupHandover : selectedBooking.returnHandover;
        if (!handover) return null;
        if (handover.status === 'submitted') {
          const mine = handover.submittedBy && user?._id && String(handover.submittedBy) === String(user._id);
          return (
            <ApprovalBar
              key={type}
              state="pending"
              label={`${type === 'pickup' ? 'Pickup' : 'Return'} handover`}
              submittedBy={mine ? 'you' : 'a team member'}
              submittedAt={handover.submittedAt ? fmtDateTime(handover.submittedAt) : undefined}
              hint="A second team member should approve; the owner can approve with a reason."
              busy={approvingType === type}
              onApprove={() => approveHandover(type)}
            />
          );
        }
        if (handover.status === 'approved') {
          return (
            <ApprovalBar
              key={type}
              state="approved"
              label={`${type === 'pickup' ? 'Pickup' : 'Return'} handover`}
              approvedAt={handover.verifiedAt ? fmtDateTime(handover.verifiedAt) : undefined}
            />
          );
        }
        return null;
      })}

      <StepRail
        steps={[
          { id: 'pickup', label: 'Pickup', description: 'Documents, pass, inspection' },
          { id: 'return', label: 'Return', description: 'Pass and inspection' },
          { id: 'close', label: 'Close', description: 'Balance and record' },
        ]}
        activeId={activePhase}
        completedIds={[
          ...(pickupReadyForReturn ? ['pickup'] : []),
          ...(returnApproved || returnHandover?.status === 'recorded_legacy' || selectedBooking.status === 'Completed'
            ? ['return']
            : []),
          ...(selectedBooking.status === 'Completed' ? ['close'] : []),
        ]}
        onSelect={(id) => openPhase(id as 'pickup' | 'return' | 'close')}
      />

      {activePhase !== 'close' && (
        <div
          className="flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1"
          role="tablist"
          aria-label={activePhase === 'pickup' ? 'Pickup sections' : 'Return sections'}
        >
          {(activePhase === 'pickup'
            ? [
                { id: 'kyc' as const, label: 'Customer documents', done: Boolean(kyc.verifiedAt) },
                { id: 'pickupQr' as const, label: 'Pickup pass', done: isPickupQrDone },
                { id: 'pickup' as const, label: 'Pickup inspection', done: pickupApproved },
              ]
            : [
                { id: 'returnQr' as const, label: 'Return pass', done: isReturnQrDone },
                { id: 'return' as const, label: 'Return inspection', done: returnApproved },
              ]
          ).map((section, index) => {
            const active = activeTab === section.id;
            return (
              <button
                key={section.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(section.id)}
                className={`flex min-h-9 flex-1 items-center justify-center gap-2 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  active ? 'bg-brand-600 text-white' : 'text-ink-soft hover:bg-brand-50'
                }`}
              >
                <span
                  className={`flex h-4 w-4 items-center justify-center rounded-full border text-[9px] ${
                    section.done
                      ? 'border-ok/50 bg-ok/10 text-ok'
                      : active
                        ? 'border-white/40 text-white'
                        : 'border-line text-ink-mute'
                  }`}
                  aria-hidden="true"
                >
                  {section.done ? '✓' : index + 1}
                </span>
                {section.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Tab 1: Staff KYC Documents Inspection (Displays all 4 customer uploaded cards) */}
      {activeTab === 'kyc' && (
        <Card className="p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line pb-4">
            <div>
              <CardTitle>Customer documents</CardTitle>
              <CardDescription>
                Check the PAN card, Aadhaar front and back, and the live selfie the customer uploaded.
              </CardDescription>
              <div className="mt-3">
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    mutation.isPending ||
                    approvingType === 'kyc' ||
                    !selectedBooking ||
                    !kyc.isComplete ||
                    Boolean(kyc.verifiedAt)
                  }
                  onClick={() => {
                    if (!selectedBooking) return;
                    // Approve the existing submitted KYC inspection. Only submit a
                    // new inspection when no KYC record has been submitted yet.
                    if (kycSubmittedForApproval) {
                      approveRecord('kyc');
                      return;
                    }
                    mutation.mutate({
                      bookingId: selectedBooking._id || '',
                      type: 'kyc',
                      kycData: { ...kyc, status: undefined, verifiedAt: undefined },
                    });
                  }}
                >
                  {kyc.verifiedAt
                    ? 'KYC verified'
                    : kycSubmittedForApproval
                      ? approvingType === 'kyc'
                        ? 'Approving…'
                        : 'Approve documents'
                      : mutation.isPending
                        ? 'Submitting…'
                        : 'Submit documents for approval'}
                </Button>
              </div>
            </div>
            <div>
              {kyc.verifiedAt ? (
                <StatusPill tone="ok" dot>KYC verified</StatusPill>
              ) : (
                <StatusPill tone="warn" dot>
                  {kyc.isComplete
                    ? 'Waiting for approval'
                    : `Pending upload (${[Boolean(kyc.panUrl || kyc.panBackUrl), Boolean(kyc.aadhaarFrontUrl), Boolean(kyc.aadhaarBackUrl), Boolean(kyc.customerPhotoUrl)].filter(Boolean).length}/4)`}
                </StatusPill>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            {/* 1. PAN Card Front */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">1. Customer PAN Card (Front)</span>
                {kyc.panUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'PAN Card (Front Inspection)', url: resolveImageUrl(kyc.panUrl) })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    Open document
                  </button>
                )}
              </div>
              {kyc.panUrl ? (
                <img
                  src={resolveImageUrl(kyc.panUrl)}
                  alt="PAN Front"
                  onClick={() => setPreviewModal({ title: 'PAN Card (Front Inspection)', url: resolveImageUrl(kyc.panUrl) })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded PAN Card yet
                </div>
              )}
            </div>

            {/* 2. PAN Card Back */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">2. Customer PAN Card (Back)</span>
                {kyc.panBackUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'PAN Card (Back Inspection)', url: resolveImageUrl(kyc.panBackUrl) })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    Open document
                  </button>
                )}
              </div>
              {kyc.panBackUrl ? (
                <img
                  src={resolveImageUrl(kyc.panBackUrl)}
                  alt="PAN Back"
                  onClick={() => setPreviewModal({ title: 'PAN Card (Back Inspection)', url: resolveImageUrl(kyc.panBackUrl) })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded PAN Card Back
                </div>
              )}
            </div>

            {/* 3. Aadhaar Front */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">3. Aadhaar Card (Front Side)</span>
                {kyc.aadhaarFrontUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Aadhaar Front Inspection', url: resolveImageUrl(kyc.aadhaarFrontUrl) })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    Open document
                  </button>
                )}
              </div>
              {kyc.aadhaarFrontUrl ? (
                <img
                  src={resolveImageUrl(kyc.aadhaarFrontUrl)}
                  alt="Aadhaar Front"
                  onClick={() => setPreviewModal({ title: 'Aadhaar Front Inspection', url: resolveImageUrl(kyc.aadhaarFrontUrl) })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded Aadhaar Front yet
                </div>
              )}
            </div>

            {/* 4. Aadhaar Back */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">4. Aadhaar Card (Back Side)</span>
                {kyc.aadhaarBackUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Aadhaar Back Inspection', url: resolveImageUrl(kyc.aadhaarBackUrl) })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    Open document
                  </button>
                )}
              </div>
              {kyc.aadhaarBackUrl ? (
                <img
                  src={resolveImageUrl(kyc.aadhaarBackUrl)}
                  alt="Aadhaar Back"
                  onClick={() => setPreviewModal({ title: 'Aadhaar Back Inspection', url: resolveImageUrl(kyc.aadhaarBackUrl) })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded Aadhaar Back yet
                </div>
              )}
            </div>

            {/* 5. Customer Selfie */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">5. Live Customer Photo / Selfie</span>
                {kyc.customerPhotoUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Customer Selfie Inspection', url: resolveImageUrl(kyc.customerPhotoUrl) })}
                    className="text-xs font-bold text-teal-700 hover:underline"
                  >
                    Open document
                  </button>
                )}
              </div>
              {kyc.customerPhotoUrl ? (
                <img
                  src={resolveImageUrl(kyc.customerPhotoUrl)}
                  alt="Customer Selfie"
                  onClick={() => setPreviewModal({ title: 'Customer Selfie Inspection', url: resolveImageUrl(kyc.customerPhotoUrl) })}
                  className="h-36 w-full object-cover rounded-lg border cursor-pointer hover:opacity-90 transition shadow-xs"
                />
              ) : (
                <div className="h-36 border-2 border-dashed rounded-lg flex items-center justify-center text-xs text-slate-400 font-medium">
                  Customer has not uploaded Selfie photo yet
                </div>
              )}
            </div>

            {/* 6. Document Identification Numbers */}
            <div className="rounded-xl border p-4 space-y-3 bg-slate-50 flex flex-col justify-center">
              <span className="text-xs font-bold text-slate-900 block">6. Document Identity Details</span>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200">
                  <span className="text-slate-500">Aadhaar No:</span>
                  <span className="font-mono font-bold text-slate-900">{kyc.aadhaarNumber || 'Not recorded'}</span>
                </div>
                <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200">
                  <span className="text-slate-500">PAN No:</span>
                  <span className="font-mono font-bold text-slate-900 uppercase">{kyc.panNumber || 'Not recorded'}</span>
                </div>
                <div className="flex items-center justify-between bg-white p-2 rounded-lg border border-slate-200">
                  <span className="text-slate-500">Verification Date:</span>
                  <span className="font-mono text-[11px] text-emerald-700 font-bold">
                    {kyc.verifiedAt ? new Date(kyc.verifiedAt).toLocaleDateString() : 'Pending'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Pickup pass */}
      {activeTab === 'pickupQr' && (
        <Card className="space-y-5 p-6">
          <div className="section-head border-b border-line pb-4">
            <div>
              <CardTitle>Pickup pass</CardTitle>
              <CardDescription>
                Show this code to the customer, or ask them to read it out. The code only works for pickup.
              </CardDescription>
            </div>
            <StatusPill tone={isPickupQrDone ? 'ok' : 'warn'} dot>
              {isPickupQrDone ? 'Pickup verified' : 'Not verified yet'}
            </StatusPill>
          </div>

          {isPickupQrDone && (
            <div className="rounded-xl border border-ok/30 bg-ok/5 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <StatusPill tone="ok" dot>Pickup pass verified</StatusPill>
                {pickupVerifiedAt && (
                  <span className="text-xs text-ink-soft">Verified {fmtDateTime(pickupVerifiedAt)}</span>
                )}
              </div>
              <p className="mt-2 text-sm text-ink-soft">
                The customer pickup authorisation is on record. You can record the pickup inspection next.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowPickupQrAgain((prev) => !prev)}
                >
                  {showPickupQrAgain ? 'Hide the code' : 'Show the code again'}
                </Button>
                <Button size="sm" onClick={() => setActiveTab('pickup')}>
                  Continue to pickup inspection
                </Button>
              </div>
            </div>
          )}

          {(!isPickupQrDone || showPickupQrAgain) && (
            <div className="grid gap-5 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
              <div className="rounded-xl border border-line bg-brand-50/40 p-5 text-center">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Pickup pass code</div>
                <div className="mx-auto mt-3 w-fit rounded-xl border border-line bg-surface p-2">
                  <QRCodeGenerator value={pickupQrValue} size={160} />
                </div>
                <code className="mt-3 block break-all text-xs font-semibold text-ink">
                  {pickupQrValue || 'No pickup pass on this booking'}
                </code>
                {pickupQrValue && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                    onClick={() => copyPassCode(pickupQrValue, 'Pickup pass code')}
                  >
                    Copy code
                  </Button>
                )}
                <p className="mt-2 text-[11px] text-ink-mute">
                  The customer scans this from their booking page in the customer portal.
                </p>
                <Button
                  type="button"
                  className="mt-3 w-full"
                  disabled={!pickupQrValue}
                  onClick={() => setShowScanner(true)}
                >
                  Open camera scanner
                </Button>
              </div>

              <Section
                title="Verify without the camera"
                description="Type the pass code or the booking number if the customer cannot show the code."
              >
                <div className="rounded-xl border border-line bg-surface p-4">
                  <label htmlFor="pickup-pass-code" className="field-label text-xs font-bold text-ink">
                    Pickup pass code or booking number
                  </label>
                  <Input
                    id="pickup-pass-code"
                    type="text"
                    value={manualCodeInput}
                    onChange={(e) => setManualCodeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleVerifyManualPickupCode();
                    }}
                    placeholder={pickupQrValue || selectedBooking.bookingNumber}
                    className="mt-1 font-mono font-semibold"
                  />
                  <Button
                    type="button"
                    className="mt-3 w-full"
                    disabled={!manualCodeInput.trim()}
                    onClick={() => void handleVerifyManualPickupCode()}
                  >
                    Verify pickup pass
                  </Button>
                </div>
                <p className="text-xs text-ink-mute">
                  Verification is checked on the server for this booking and purpose. A return code will not work here.
                </p>
              </Section>
            </div>
          )}
        </Card>
      )}

      {/* Pickup inspection */}
      {activeTab === 'pickup' && (
        <Card className="!p-0">
          <div className="space-y-5 p-6">
            <div className="section-head">
              <div>
                <CardTitle>Pickup inspection</CardTitle>
                <CardDescription>
                  Record the starting {meterLabel}, the asset's condition and the checks configured for{' '}
                  {assetClassLabel(assetClass)}.
                </CardDescription>
              </div>
              <StatusPill
                tone={pickupApproved ? 'ok' : pickupHandover?.status === 'submitted' ? 'warn' : pickupHandover?.status === 'rejected' ? 'danger' : 'neutral'}
                dot
              >
                {pickupApproved
                  ? 'Approved'
                  : pickupHandover?.status === 'submitted'
                    ? 'Waiting for approval'
                    : 'Not submitted'}
              </StatusPill>
            </div>

            {draftRestored.pickup && (
              <div className="flex flex-col gap-2 rounded-lg border border-info/25 bg-info/5 p-3 text-xs text-ink-soft sm:flex-row sm:items-center sm:justify-between">
                <span>A draft saved on this device was restored. Submit it when you are ready; it is not final yet.</span>
                {!queuedForBooking.some((row) => row.type === 'pickup') && (
                  <Button size="sm" variant="secondary" onClick={() => setDiscardDraft('pickup')}>
                    Discard draft
                  </Button>
                )}
              </div>
            )}

            {pickupHandover?.status === 'rejected' && (
              <div className="rounded-lg border border-danger/25 bg-danger/10 p-3 text-xs text-danger">
                This pickup was declined. {pickupHandover?.rejectionReason || 'Check the record and resubmit.'}
              </div>
            )}

            {!isPickupQrDone && (
              <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs text-ink-soft">
                The pickup pass has not been verified. Verify it on the pickup pass tab before the handover can be
                approved. You can still record readings and evidence here.
              </div>
            )}

            {pickupLocked && (
              <div className="rounded-lg border border-line bg-brand-50/50 p-3 text-xs text-ink-soft">
                This pickup is{' '}
                {pickupApproved
                  ? 'approved'
                  : pickupHandover?.status === 'submitted'
                    ? 'waiting for approval'
                    : pickupHandover?.status === 'recorded_legacy'
                      ? 'recorded as a legacy handover'
                      : 'closed with the booking'}{' '}
                and is locked.{' '}
                {pickupHandover?.status === 'recorded_legacy'
                  ? 'It was imported from legacy data and was not retro-approved.'
                  : 'The approval bar at the top of the page shows who submitted it and when.'}
              </div>
            )}

            <Section
              title="Readings"
              description="These are the values the return inspection is compared against."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-brand-50/40 p-3.5 space-y-1.5">
                  <label htmlFor="pickup-meter" className="field-label text-xs font-bold text-ink">
                    Starting {meterLabel} {meterUnit === 'hours' ? '(hours)' : '(km)'}{' '}
                    <span className="text-danger">*</span>
                  </label>
                  <Input
                    id="pickup-meter"
                    type="number"
                    value={pickupOdo}
                    onChange={(e) => setPickupOdo(e.target.value)}
                    placeholder={meterUnit === 'hours' ? 'e.g. 1250' : 'e.g. 12450'}
                    className="bg-surface font-mono font-bold"
                    aria-invalid={Boolean(pickupError)}
                    aria-describedby={pickupError ? 'pickup-error' : undefined}
                  />
                </div>

                <div className="rounded-xl border border-line bg-brand-50/40 p-3.5 space-y-1.5">
                  <label htmlFor="pickup-fuel" className="field-label text-xs font-bold text-ink">
                    Fuel or charge level
                  </label>
                  <select
                    id="pickup-fuel"
                    value={pickupFuel}
                    onChange={(e) => setPickupFuel(e.target.value)}
                    className="h-10 w-full rounded-md border border-line bg-surface p-2 text-sm font-semibold"
                  >
                    <option value="">Not recorded</option>
                    <option value="100">100% (full)</option>
                    <option value="75">75%</option>
                    <option value="50">50% (half)</option>
                    <option value="25">25%</option>
                    <option value="0">0% (empty)</option>
                  </select>
                </div>
              </div>
              {pickupError && <InlineError id="pickup-error">{pickupError}</InlineError>}
            </Section>

            <Section
              title="Checklist"
              description="Required items come from this asset type's checklist. They must be completed before saving."
            >
              {renderTemplateChecklist(pickupChecklist, setPickupChecklist)}
            </Section>

            <Section
              title="Condition evidence"
              description="Record a short walk-around video and still photos. Evidence is stored privately and linked to this booking."
            >
              <MediaRecorderRecorder
                label="360° pickup video"
                value={pickupVideo}
                onVideoCaptured={(url) => {
                  revokeLocalMediaUrl(pickupVideo);
                  setPickupVideo(url);
                  toast('Pickup video recorded.', 'ok');
                }}
                onVideoCleared={() => {
                  revokeLocalMediaUrl(pickupVideo);
                  setPickupVideo('');
                }}
              />

              <div className="rounded-xl border border-line bg-brand-50/40 p-3.5 space-y-2">
                <label htmlFor="pickup-photos" className="field-label flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-ink">
                  <span>Condition photos</span>
                  <span className="text-[10px] font-normal text-ink-mute">Body, meter and fuel or charge gauge</span>
                </label>
                <input
                  id="pickup-photos"
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handlePhotoAdd(setPickupPhotos)}
                  className="text-xs font-medium text-ink-soft file:mr-3 file:rounded-md file:border-0 file:bg-brand-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-800 hover:file:bg-brand-200"
                />
                {pickupPhotos.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 pt-2 sm:grid-cols-6">
                    {pickupPhotos.map((img, i) => (
                      <MediaTile
                        key={i}
                        src={img}
                        alt={`Pickup photo ${i + 1}`}
                        uploading={pickupUpload.photos[i] != null && pickupUpload.photos[i] < 100}
                        progress={pickupUpload.photos[i] ?? undefined}
                        onRemove={() => setPickupPhotos((prev) => {
                          revokeLocalMediaUrl(prev[i]);
                          return prev.filter((_, idx) => idx !== i);
                        })}
                      />
                    ))}
                  </div>
                )}
              </div>
            </Section>

            <Section title="Notes" description="Anything the next team member should know about this handover.">
              <Textarea
                rows={3}
                value={pickupNotes}
                onChange={(e) => setPickupNotes(e.target.value)}
                placeholder="For example: small scratch on the rear bumper, spare key handed over, child seat fitted."
              />
            </Section>
          </div>

          <div className="sticky-action-bar">
            <p role="status" aria-live="polite" className="mr-auto text-xs text-ink-mute">
              {pickupUpload.video != null
                ? `Uploading pickup video · ${pickupUpload.video}%`
                : Object.values(pickupUpload.photos).some((value) => value != null && value < 100)
                  ? 'Uploading condition photos…'
                  : 'Submitting sends this record for a second-person approval. Nothing is final until it is approved.'}
            </p>
            <Button
              onClick={handleSavePickup}
              loading={mutation.isPending}
              disabled={pickupLocked || activeUpload === 'pickup'}
            >
              Submit pickup for approval
            </Button>
            {activeUpload === 'pickup' && (
              <Button variant="secondary" onClick={() => cancelUpload('pickup')}>
                Cancel upload
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* Return pass */}
      {activeTab === 'returnQr' && (
        <Card className="space-y-5 p-6">
          <div className="section-head border-b border-line pb-4">
            <div>
              <CardTitle>Return pass</CardTitle>
              <CardDescription>
                Verify the customer's return pass at drop-off. A pickup pass cannot be used here.
              </CardDescription>
            </div>
            <StatusPill tone={isReturnQrDone ? 'ok' : 'warn'} dot>
              {isReturnQrDone ? 'Return verified' : 'Not verified yet'}
            </StatusPill>
          </div>

          {!pickupReadyForReturn && (
            <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs text-ink-soft">
              The pickup handover is not approved yet. Finish and approve the pickup before closing the return.
            </div>
          )}

          {isReturnQrDone && (
            <div className="rounded-xl border border-ok/30 bg-ok/5 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <StatusPill tone="ok" dot>Return pass verified</StatusPill>
                {returnVerifiedAt && (
                  <span className="text-xs text-ink-soft">Verified {fmtDateTime(returnVerifiedAt)}</span>
                )}
              </div>
              <p className="mt-2 text-sm text-ink-soft">
                The return authorisation is on record. You can record the return inspection next.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowReturnQrAgain((prev) => !prev)}
                >
                  {showReturnQrAgain ? 'Hide the code' : 'Show the code again'}
                </Button>
                <Button size="sm" onClick={() => setActiveTab('return')}>
                  Continue to return inspection
                </Button>
              </div>
            </div>
          )}

          {(!isReturnQrDone || showReturnQrAgain) && (
            <div className="grid gap-5 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
              <div className="rounded-xl border border-line bg-brand-50/40 p-5 text-center">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Return pass code</div>
                <div className="mx-auto mt-3 w-fit rounded-xl border border-line bg-surface p-2">
                  <QRCodeGenerator value={returnQrValue} size={160} />
                </div>
                <code className="mt-3 block break-all text-xs font-semibold text-ink">
                  {returnQrValue || 'No return pass on this booking'}
                </code>
                {returnQrValue && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                    onClick={() => copyPassCode(returnQrValue, 'Return pass code')}
                  >
                    Copy code
                  </Button>
                )}
                <p className="mt-2 text-[11px] text-ink-mute">
                  The customer shows this code from their booking page when they return the asset.
                </p>
                <Button
                  type="button"
                  className="mt-3 w-full"
                  disabled={!returnQrValue}
                  onClick={() => setShowScanner(true)}
                >
                  Open camera scanner
                </Button>
              </div>

              <Section
                title="Verify without the camera"
                description="Type the return pass code or the booking number if the customer cannot show the code."
              >
                <div className="rounded-xl border border-line bg-surface p-4">
                  <label htmlFor="return-pass-code" className="field-label text-xs font-bold text-ink">
                    Return pass code or booking number
                  </label>
                  <Input
                    id="return-pass-code"
                    type="text"
                    value={manualReturnCodeInput}
                    onChange={(e) => setManualReturnCodeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleVerifyManualReturnCode();
                    }}
                    placeholder={returnQrValue || selectedBooking.bookingNumber}
                    className="mt-1 font-mono font-semibold"
                  />
                  <Button
                    type="button"
                    className="mt-3 w-full"
                    disabled={!manualReturnCodeInput.trim()}
                    onClick={() => void handleVerifyManualReturnCode()}
                  >
                    Verify return pass
                  </Button>
                </div>
                <p className="text-xs text-ink-mute">
                  Verification is checked on the server for this booking and purpose. The pickup pass will not work here.
                </p>
              </Section>
            </div>
          )}
        </Card>
      )}

      {/* Return inspection */}
      {activeTab === 'return' && (
        <Card className="!p-0">
          <div className="space-y-5 p-6">
            <div className="section-head">
              <div>
                <CardTitle>Return inspection</CardTitle>
                <CardDescription>
                  Record the ending {meterLabel}, the return condition and any damage. The booking closes after this
                  record is approved and the balance is settled.
                </CardDescription>
              </div>
              <StatusPill
                tone={returnApproved ? 'ok' : returnHandover?.status === 'submitted' ? 'warn' : returnHandover?.status === 'rejected' ? 'danger' : 'neutral'}
                dot
              >
                {returnApproved
                  ? 'Approved'
                  : returnHandover?.status === 'submitted'
                    ? 'Waiting for approval'
                    : 'Not submitted'}
              </StatusPill>
            </div>

            {draftRestored.return && (
              <div className="flex flex-col gap-2 rounded-lg border border-info/25 bg-info/5 p-3 text-xs text-ink-soft sm:flex-row sm:items-center sm:justify-between">
                <span>A draft saved on this device was restored. Submit it when you are ready; it is not final yet.</span>
                {!queuedForBooking.some((row) => row.type === 'return') && (
                  <Button size="sm" variant="secondary" onClick={() => setDiscardDraft('return')}>
                    Discard draft
                  </Button>
                )}
              </div>
            )}

            {returnHandover?.status === 'rejected' && (
              <div className="rounded-lg border border-danger/25 bg-danger/10 p-3 text-xs text-danger">
                This return was declined. {returnHandover?.rejectionReason || 'Check the record and resubmit.'}
              </div>
            )}

            {!isReturnQrDone && (
              <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs text-ink-soft">
                The return pass has not been verified. Verify it on the return pass tab before the return can be
                approved.
              </div>
            )}

            {returnLocked && (
              <div className="rounded-lg border border-line bg-brand-50/50 p-3 text-xs text-ink-soft">
                This return is{' '}
                {returnApproved
                  ? 'approved'
                  : returnHandover?.status === 'submitted'
                    ? 'waiting for approval'
                    : returnHandover?.status === 'recorded_legacy'
                      ? 'recorded as a legacy handover'
                      : 'closed with the booking'}{' '}
                and is locked.{' '}
                {returnHandover?.status === 'recorded_legacy'
                  ? 'It was imported from legacy data and was not retro-approved.'
                  : 'The approval bar at the top of the page shows who submitted it and when.'}
              </div>
            )}

            <div className="rounded-xl border border-line bg-brand-50/40 p-4">
              <div className="text-xs font-bold text-ink">Reference from pickup</div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-soft">
                <span>
                  Starting {meterLabel}:{' '}
                  <strong className="text-ink">
                    {pickupOdo ? `${pickupOdo} ${meterUnit === 'hours' ? 'hours' : 'km'}` : 'not recorded'}
                  </strong>
                </span>
                <span>
                  Fuel or charge:{' '}
                  <strong className="text-ink">{pickupFuel !== '' ? `${pickupFuel}%` : 'not recorded'}</strong>
                </span>
                {pickupNotes && <span>Pickup notes: <em>{pickupNotes}</em></span>}
              </div>
            </div>

            {usageSettlement && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 text-xs text-ink-soft">
                <div className="font-bold text-ink">Trip usage settlement</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    Used:{' '}
                    <strong className="text-ink">
                      {usageSettlement.usedUnits} {usageSettlement.unit === 'hours' ? 'hrs' : 'km'}
                    </strong>
                  </span>
                  <span>
                    Included:{' '}
                    <strong className="text-ink">
                      {usageSettlement.includedUnits != null
                        ? `${usageSettlement.includedUnits} ${usageSettlement.unit === 'hours' ? 'hrs' : 'km'}`
                        : 'not metered'}
                    </strong>
                  </span>
                  {Number(usageSettlement.extraUnits) > 0 && (
                    <span>
                      Excess:{' '}
                      <strong className="text-ink">
                        {usageSettlement.extraUnits} {usageSettlement.unit === 'hours' ? 'hrs' : 'km'} ·{' '}
                        {inr(Number(usageSettlement.extraAmount || 0))}
                      </strong>
                    </span>
                  )}
                  <Badge tone={usageSettlement.status === 'pending_review' ? 'warn' : 'ok'}>
                    {usageSettlement.status === 'pending_review' ? 'Excess pending review' : 'Settled'}
                  </Badge>
                </div>
              </div>
            )}

            <Section
              title="Readings"
              description="Enter what the asset reads now. The ending reading cannot be lower than the starting reading."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-brand-50/40 p-3.5 space-y-1.5">
                  <label htmlFor="return-meter" className="field-label text-xs font-bold text-ink">
                    Ending {meterLabel} {meterUnit === 'hours' ? '(hours)' : '(km)'}{' '}
                    <span className="text-danger">*</span>
                  </label>
                  <Input
                    id="return-meter"
                    type="number"
                    value={returnOdo}
                    onChange={(e) => setReturnOdo(e.target.value)}
                    placeholder={meterUnit === 'hours' ? 'e.g. 1290' : 'e.g. 12680'}
                    className="bg-surface font-mono font-bold"
                    aria-invalid={Boolean(returnError)}
                    aria-describedby={returnError ? 'return-error' : undefined}
                  />
                </div>

                <div className="rounded-xl border border-line bg-brand-50/40 p-3.5 space-y-1.5">
                  <label htmlFor="return-fuel" className="field-label text-xs font-bold text-ink">
                    Return fuel or charge level
                  </label>
                  <select
                    id="return-fuel"
                    value={returnFuel}
                    onChange={(e) => setReturnFuel(e.target.value)}
                    className="h-10 w-full rounded-md border border-line bg-surface p-2 text-sm font-semibold"
                  >
                    <option value="">Not recorded</option>
                    <option value="100">100% (full)</option>
                    <option value="75">75%</option>
                    <option value="50">50% (half)</option>
                    <option value="25">25%</option>
                    <option value="0">0% (empty)</option>
                  </select>
                </div>
              </div>
              {returnError && <InlineError id="return-error">{returnError}</InlineError>}
            </Section>

            <Section
              title="Checklist"
              description="Uses the same asset-type checklist as pickup, so nothing is missed at drop-off."
            >
              {renderTemplateChecklist(returnChecklist, setReturnChecklist)}
            </Section>

            <Section
              title="Condition evidence"
              description="Record a short walk-around video and still photos of the returned asset."
            >
              <MediaRecorderRecorder
                label="360° return video"
                value={returnVideo}
                onVideoCaptured={(url) => {
                  revokeLocalMediaUrl(returnVideo);
                  setReturnVideo(url);
                  toast('Return video recorded.', 'ok');
                }}
                onVideoCleared={() => {
                  revokeLocalMediaUrl(returnVideo);
                  setReturnVideo('');
                }}
              />

              <div className="rounded-xl border border-line bg-brand-50/40 p-3.5 space-y-2">
                <label htmlFor="return-photos" className="field-label flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-ink">
                  <span>Return condition photos</span>
                  <span className="text-[10px] font-normal text-ink-mute">Body, meter, fuel or charge and damage</span>
                </label>
                <input
                  id="return-photos"
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handlePhotoAdd(setReturnPhotos)}
                  className="text-xs font-medium text-ink-soft file:mr-3 file:rounded-md file:border-0 file:bg-brand-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-800 hover:file:bg-brand-200"
                />
                {returnPhotos.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 pt-2 sm:grid-cols-6">
                    {returnPhotos.map((img, i) => (
                      <MediaTile
                        key={i}
                        src={img}
                        alt={`Return photo ${i + 1}`}
                        uploading={returnUpload.photos[i] != null && returnUpload.photos[i] < 100}
                        progress={returnUpload.photos[i] ?? undefined}
                        onRemove={() => setReturnPhotos((prev) => {
                          revokeLocalMediaUrl(prev[i]);
                          return prev.filter((_, idx) => idx !== i);
                        })}
                      />
                    ))}
                  </div>
                )}
              </div>
            </Section>

            <Section title="Notes" description="Damage, cleaning, tolls or anything the close-out step should know.">
              <Textarea
                rows={3}
                value={returnNotes}
                onChange={(e) => setReturnNotes(e.target.value)}
                placeholder="For example: new kerb mark on the front left wheel, interior needs cleaning, fuel below pickup level."
              />
            </Section>
          </div>

          <div className="sticky-action-bar">
            <p role="status" aria-live="polite" className="mr-auto text-xs text-ink-mute">
              {returnUpload.video != null
                ? `Uploading return video · ${returnUpload.video}%`
                : Object.values(returnUpload.photos).some((value) => value != null && value < 100)
                  ? 'Uploading return photos…'
                  : pickupReadyForReturn
                    ? 'Submitting sends this record for a second-person approval. The booking closes after approval and payment.'
                    : 'Approve the pickup handover before submitting the return inspection.'}
            </p>
            <Button
              onClick={handleSaveReturn}
              loading={mutation.isPending}
              disabled={returnLocked || !pickupReadyForReturn || activeUpload === 'return'}
            >
              Submit return for approval
            </Button>
            {activeUpload === 'return' && (
              <Button variant="secondary" onClick={() => cancelUpload('return')}>
                Cancel upload
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* Close-out */}
      {activeTab === 'close' && (
        <div className="space-y-4">
          <Card className="p-6">
            <div className="section-head border-b border-line pb-4">
              <div>
                <CardTitle>Close this handover</CardTitle>
                <CardDescription>
                  The final check. Both approvals and the payment balance are read from the server.
                </CardDescription>
              </div>
              <StatusPill tone={selectedBooking.status === 'Completed' ? 'ok' : 'warn'} dot>
                {selectedBooking.status === 'Completed' ? 'Booking completed' : 'Booking still open'}
              </StatusPill>
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <Section title="Approvals">
                <DataList
                  columns={1}
                  items={[
                    {
                      label: 'Pickup',
                      value: pickupStateText.charAt(0).toUpperCase() + pickupStateText.slice(1),
                      hint: pickupHandover?.verifiedAt
                        ? fmtDateTime(pickupHandover.verifiedAt)
                        : pickupRecorded && pickupHandover?.completedAt
                          ? `Recorded ${fmtDateTime(pickupHandover.completedAt)}`
                          : pickupVerifiedAt
                            ? `Pass verified ${fmtDateTime(pickupVerifiedAt)}`
                            : undefined,
                    },
                    {
                      label: 'Return',
                      value: returnStateText.charAt(0).toUpperCase() + returnStateText.slice(1),
                      hint: returnHandover?.verifiedAt
                        ? fmtDateTime(returnHandover.verifiedAt)
                        : returnRecorded && returnHandover?.completedAt
                          ? `Recorded ${fmtDateTime(returnHandover.completedAt)}`
                          : returnVerifiedAt
                            ? `Pass verified ${fmtDateTime(returnVerifiedAt)}`
                            : undefined,
                    },
                    {
                      label: 'Contract',
                      value: selectedBooking.digitalContract?.contractNumber || 'Not generated yet',
                    },
                    {
                      label: 'Booking status',
                      value: selectedBooking.status,
                    },
                  ]}
                />
              </Section>

              <Section title="Payment">
                <DataList
                  columns={1}
                  items={[
                    { label: 'Total', value: inr(totalAmount) },
                    {
                      label: 'Paid',
                      value: inr(paidAmount),
                      hint:
                        paidAmount > totalAmount + 0.009
                          ? 'Recorded payments are higher than the booking total. Check the payments ledger.'
                          : undefined,
                    },
                    {
                      label: 'Balance',
                      value: (
                        <span className={balanceAmount > 0 ? 'font-bold text-warn' : 'font-bold text-ok'}>
                          {inr(balanceAmount)}
                        </span>
                      ),
                      hint: balanceAmount > 0 ? 'Collect the balance before closing.' : 'No balance outstanding.',
                    },
                  ]}
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    to="/admin/finance/revenue"
                    className="inline-flex min-h-9 items-center rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink-soft hover:bg-brand-50"
                  >
                    Open revenue collections
                  </Link>
                  <Link
                    to={`/admin/contracts?contract=${selectedBooking._id}`}
                    className="inline-flex min-h-9 items-center rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink-soft hover:bg-brand-50"
                  >
                    Open contract
                  </Link>
                </div>
              </Section>
            </div>

            <div className="mt-5 rounded-xl border border-line bg-brand-50/40 p-4">
              <div className="text-sm font-bold text-ink">Handover summary</div>
              <p className="mt-1 text-xs text-ink-soft">
                Review the readings, evidence and payment before the trip is closed. Closing is recorded against your
                user in the audit history.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={() => setHandshakeSummaryModal(selectedBooking)}
                  disabled={!canOpenSummary}
                >
                  Open handover summary
                </Button>
                {!canOpenSummary && (
                  <span className="self-center text-xs text-ink-mute">
                    The return must be approved before the trip can be closed.
                  </span>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Staff QR Scanner Modal */}
      {showScanner && (
        <QRScannerModal
          title="Staff Handshake Scanner"
          subtitle="Point camera at customer's Booking QR Pass"
          onScanSuccess={async (token) => {
            setShowScanner(false);
            if (!selectedBooking) return;
            if (activeTab === 'pickupQr') {
              // Server QR validation already succeeded; persist with the staff
              // inspection submission, not a customer handover call.
              emitHandoverRealtimeEvent({
                type: 'PICKUP_QR_VERIFIED',
                bookingId: selectedBooking._id,
                bookingNumber: selectedBooking.bookingNumber,
                senderRole: 'admin',
                timestamp: new Date().toISOString(),
              });
              setPickupQrVerified(true);
              toast('Pickup code verified.', 'ok');
              setActiveTab('pickup');
            } else if (activeTab === 'returnQr') {
              // Server QR validation already succeeded; persist with the staff
              // inspection submission, not a customer handover call.
              emitHandoverRealtimeEvent({
                type: 'RETURN_QR_VERIFIED',
                bookingId: selectedBooking._id,
                bookingNumber: selectedBooking.bookingNumber,
                senderRole: 'admin',
                timestamp: new Date().toISOString(),
              });
              setReturnQrVerified(true);
              toast('Return code verified.', 'ok');
              setActiveTab('return');
            } else {
              setHandshakeSummaryModal(selectedBooking);
              toast(`QR Pass Token ${token} verified!`, 'ok');
            }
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

      {/* Complete Trip Handshake & Payment Summary Modal */}
      {handshakeSummaryModal && selectedBooking && (
        <TripHandshakeSummaryModal
          isOpen={Boolean(handshakeSummaryModal && selectedBooking)}
          onClose={() => setHandshakeSummaryModal(null)}
          booking={selectedBooking}
          pickupOdo={Number(pickupOdo) || 0}
          returnOdo={Number(returnOdo) || 0}
          companyId={selectedBooking.companyId || user?.companyId}
          onSuccessClose={() => {
            setHandshakeSummaryModal(null);
            queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
            navigate('/admin/handover');
          }}
        />
      )}

      <ConfirmDanger
        open={Boolean(discardDraft)}
        title="Discard this local draft"
        description={
          <span>
            This removes the draft copy from this device. Any handover already sent to the server is not affected.
          </span>
        }
        confirmLabel="Discard draft"
        onClose={() => setDiscardDraft(null)}
        onConfirm={() => {
          const type = discardDraft;
          if (type) void discardLocalDraft(type);
        }}
      />

      <ConfirmDanger
        open={Boolean(pendingSelfApproval)}
        title={pendingSelfApproval === 'kyc' ? 'Approve your own document check' : 'Approve your own handover'}
        description={
          <span>
            {pendingSelfApproval === 'kyc'
              ? 'A second team member should approve these documents. As the owner, you can approve them yourself, but the reason is stored permanently in the audit history.'
              : 'A second team member should approve this record. As the owner, you can approve it yourself, but the reason is stored permanently in the audit history.'}
          </span>
        }
        confirmLabel="Approve with reason"
        requireReason
        reasonLabel="Why are you approving your own record?"
        minReasonLength={5}
        busy={Boolean(approvingType)}
        onClose={() => setPendingSelfApproval(null)}
        onConfirm={(reason) => {
          const type = pendingSelfApproval;
          setPendingSelfApproval(null);
          if (type) void performApproval(type, reason);
        }}
      />
    </div>
  );
}



