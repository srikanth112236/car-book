import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  ImagePlus,
  Upload,
  X,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, uploadFile } from '../api/client';
import { useSession } from '../auth/SessionContext';
import { OnboardingStepper } from '../components/OnboardingStepper';
import {
  AadhaarDocumentCard,
  DlDocumentCard,
  InsuranceDocumentCard,
  PanDocumentCard,
  PermitDocumentCard,
  PucDocumentCard,
  RcDocumentCard,
  SelfieRecordCard,
} from '../components/kyc/DocumentCards';
import { SkeletonBlock } from '../components/ui/Skeleton';
import {
  CAPTAIN_KYC_STATUS_QUERY_KEY,
  useCaptainKycStatus,
} from '../hooks/useCaptainKycStatus';
import type { KycDocCards } from '../lib/kyc-api';
import { fonts, radii } from '../theme/tokens';

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';

type DocSpec = {
  type:
    | 'aadhaar'
    | 'pan'
    | 'driving_licence'
    | 'rc'
    | 'insurance'
    | 'puc'
    | 'permit'
    | 'selfie';
  label: string;
  required: boolean;
  needsNumber: boolean;
  needsExpiry: boolean;
  placeholderNum?: string;
  hint?: string;
};

const DOC_SPECS: DocSpec[] = [
  {
    type: 'rc',
    label: 'Vehicle RC',
    required: true,
    needsNumber: true,
    needsExpiry: true,
    placeholderNum: 'TS09AB1234',
    hint: 'Registration number, e.g. TS09AB1234',
  },
  {
    type: 'driving_licence',
    label: 'Driving Licence',
    required: true,
    needsNumber: true,
    needsExpiry: true,
    placeholderNum: 'TS0920200012345',
    hint: 'Number + DOB (DD/MM/YYYY) for instant check',
  },
  {
    type: 'aadhaar',
    label: 'Aadhaar Card',
    required: true,
    needsNumber: true,
    needsExpiry: false,
    placeholderNum: '123456789012',
    hint: '12 digits, spaces allowed',
  },
  {
    type: 'pan',
    label: 'PAN Card',
    required: true,
    needsNumber: true,
    needsExpiry: false,
    placeholderNum: 'ABCDE1234F',
    hint: '10 characters, e.g. ABCDE1234F',
  },
  {
    type: 'selfie',
    label: 'Live Pilot Selfie',
    required: true,
    needsNumber: false,
    needsExpiry: false,
    hint: 'Clear face in bright light',
  },
  {
    type: 'insurance',
    label: 'Motor Insurance',
    required: true,
    needsNumber: true,
    needsExpiry: true,
    placeholderNum: 'POL99887766',
    hint: 'Policy number, 6-30 characters',
  },
  {
    type: 'puc',
    label: 'PUC Certificate',
    required: true,
    needsNumber: true,
    needsExpiry: true,
    placeholderNum: 'PUC11223344',
    hint: 'Certificate number, 6-30 characters',
  },
  {
    type: 'permit',
    label: 'Commercial Permit',
    required: false,
    needsNumber: true,
    needsExpiry: true,
    placeholderNum: 'PRM556677',
    hint: 'Permit number, 6-30 characters',
  },
];

type ServerDoc = {
  documentId: string;
  type: string;
  status: string;
  vehicleId?: string;
  required?: boolean;
  numberMasked?: string;
  expiresAt?: string;
  rejectionReason?: string;
  expiryState?: string;
  daysUntilExpiry?: number;
  verifiedAt?: string;
  uploadedAt?: string;
  manualReview?: boolean;
  verificationProvider?: string;
};

const VEHICLE_DOC_TYPES = new Set(['rc', 'insurance', 'puc', 'permit']);
const normalizePlate = (v?: string | null) => String(v ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

const DOCS_CACHE_KEY = 'kwiqdo_verified_docs_cache_v1';

type VehicleRow = {
  vehicleId: string;
  active?: boolean;
  vehicleClass?: string;
  registrationNumber?: string;
};

function docStatusLabel(status?: string): string {
  const value = String(status ?? '').toLowerCase();
  if (!value) return 'MISSING';
  if (value === 'under_review') return 'REVIEW';
  if (value === 'pending') return 'PENDING';
  if (value === 'approved' || value === 'verified') return 'VERIFIED';
  if (value === 'rejected') return 'REJECTED';
  if (value === 'expired') return 'EXPIRED';
  return value.toUpperCase();
}

function isSubmittedDocStatus(status?: string): boolean {
  return (
    status === 'pending' ||
    status === 'approved' ||
    status === 'verified' ||
    status === 'under_review'
  );
}

function isFutureDateString(value: string): boolean {
  return new Date(value).getTime() > Date.now();
}

function isFutureDateLoose(value?: string | null): boolean {
  if (!value) return false;
  const raw = String(value).trim();
  const dmy = raw.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  const dt = dmy
    ? new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
    : new Date(raw);
  return Number.isFinite(dt.getTime()) && dt.getTime() > Date.now();
}

function formatDobInput(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

function formatIsoDateInput(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 4) return d;
  if (d.length <= 6) return `${d.slice(0, 4)}-${d.slice(4)}`;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
}

function formatDateShort(value?: string | null): string {
  if (!value) return '—';
  const raw = String(value).trim();
  const dmy = raw.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmy) return `${dmy[1]}/${dmy[2]}/${dmy[3]}`;
  const dt = new Date(raw);
  if (!Number.isFinite(dt.getTime())) return raw;
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function InfoRow({ label, value }: { label: string; value?: string | null }) {
  const clean = value?.trim();
  if (!clean || clean === '—') return null;
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} numberOfLines={2}>
        {clean}
      </Text>
    </View>
  );
}

export default function CaptainDocumentsScreen() {
  const qc = useQueryClient();
  const { refreshProfile } = useSession();
  const { data: kycStatus } = useCaptainKycStatus();

  const [expandedType, setExpandedType] = useState<string>('rc');
  const [previewSpec, setPreviewSpec] = useState<DocSpec | null>(null);
  const [pickedUri, setPickedUri] = useState<Record<string, string>>({});
  const [docNumbers, setDocNumbers] = useState<Record<string, string>>({});
  const [docExpiries, setDocExpiries] = useState<Record<string, string>>({});
  const [uploadingType, setUploadingType] = useState<string | null>(null);
  const [error, setError] = useState('');

  const [rcInputMode, setRcInputMode] = useState<'number' | 'image'>('number');
  const [dlInputMode, setDlInputMode] = useState<'number' | 'image'>('number');
  const [docInputModes, setDocInputModes] = useState<Record<string, 'number' | 'image'>>({});
  const getDocMode = (type: string): 'number' | 'image' => {
    if (type === 'rc') return rcInputMode;
    if (type === 'driving_licence') return dlInputMode;
    return docInputModes[type] ?? 'number';
  };
  const setDocMode = (type: string, mode: 'number' | 'image') => {
    if (type === 'rc') setRcInputMode(mode);
    else if (type === 'driving_licence') setDlInputMode(mode);
    else setDocInputModes((prev) => ({ ...prev, [type]: mode }));
  };
  const [dlDob, setDlDob] = useState('');
  const [rcChecking, setRcChecking] = useState(false);
  const [dlChecking, setDlChecking] = useState(false);
  const [rcVerifiedForVehicleId, setRcVerifiedForVehicleId] = useState<string | null>(null);
  const [rcCheckResult, setRcCheckResult] = useState<{
    status: 'valid' | 'needs_review' | 'invalid';
    verified: boolean;
    provider: string;
    reasonCode?: string;
    details?: KycDocCards['rc'] | null;
  } | null>(null);
  const [dlCheckResult, setDlCheckResult] = useState<{
    status: 'valid' | 'needs_review' | 'invalid';
    verified: boolean;
    provider: string;
    reasonCode?: string;
    details?: KycDocCards['dl'] | null;
  } | null>(null);

  const [cachedDocs, setCachedDocs] = useState<ServerDoc[]>([]);

  useEffect(() => {
    void Promise.all([
      SecureStore.getItemAsync('kwiqdo_verified_rc_card').catch(() => null),
      SecureStore.getItemAsync('kwiqdo_verified_dl_card').catch(() => null),
      SecureStore.getItemAsync(DOCS_CACHE_KEY).catch(() => null),
    ]).then(([rcRaw, dlRaw, docsRaw]) => {
      if (rcRaw) {
        try {
          const parsed = JSON.parse(rcRaw);
          if (parsed?.status === 'valid') setRcCheckResult(parsed);
        } catch {
          /* ignore */
        }
      }
      if (dlRaw) {
        try {
          const parsed = JSON.parse(dlRaw);
          if (parsed?.status === 'valid') setDlCheckResult(parsed);
        } catch {
          /* ignore */
        }
      }
      if (docsRaw) {
        try {
          const parsed = JSON.parse(docsRaw);
          if (Array.isArray(parsed)) setCachedDocs(parsed);
        } catch {
          /* ignore */
        }
      }
    });
  }, []);

  const { data: docs = [], isLoading } = useQuery<ServerDoc[]>({
    queryKey: ['rider-documents'],
    queryFn: () => api<ServerDoc[]>('/rider/documents'),
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const { data: vehicles = [] } = useQuery<VehicleRow[]>({
    queryKey: ['rider-vehicles'],
    queryFn: () => api<VehicleRow[]>('/rider/vehicles'),
  });

  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const activeVehicle =
    (selectedVehicleId ? vehicles.find((v) => v.vehicleId === selectedVehicleId) : undefined) ??
    vehicles.find((v) => v.active) ??
    vehicles[0];
  const activeVehicleId = activeVehicle?.vehicleId;

  // Load per-vehicle cached RC card whenever active/selected vehicle changes.
  useEffect(() => {
    if (!activeVehicleId) return;
    void SecureStore.getItemAsync(`kwiqdo_verified_rc_card_${activeVehicleId}`)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed?.status === 'valid') {
          setRcCheckResult(parsed);
          setRcVerifiedForVehicleId(activeVehicleId);
        }
      })
      .catch(() => {});
  }, [activeVehicleId]);

  const belongsToSelectedVehicle = (doc: ServerDoc): boolean => {
    if (!VEHICLE_DOC_TYPES.has(doc.type)) return true;
    if (!activeVehicleId) return true;
    if (doc.vehicleId) return String(doc.vehicleId) === String(activeVehicleId);
    // Legacy row without vehicleId only applies when captain has a single vehicle.
    return vehicles.length <= 1;
  };

  const docsByType = new Map<string, ServerDoc>();
  // Hydrate from persisted cache first for instant load, then ALWAYS let live server rows override
  // so real-time `expired` / `rejected` / `pending` updates are never hidden by stale cache.
  for (const d of cachedDocs) {
    if (!d?.type || !belongsToSelectedVehicle(d)) continue;
    docsByType.set(d.type, d);
  }
  for (const d of docs) {
    if (!d?.type || !belongsToSelectedVehicle(d)) continue;
    docsByType.set(d.type, d);
  }

  // Persist verified/submitted non-expired rows whenever fresh server docs arrive.
  useEffect(() => {
    if (!docs.length) return;
    const validForCache = docs.filter(
      (d) =>
        isSubmittedDocStatus(String(d.status).toLowerCase()) &&
        d.expiryState !== 'expired' &&
        (!d.expiresAt || new Date(d.expiresAt).getTime() > Date.now()),
    );
    void SecureStore.setItemAsync(DOCS_CACHE_KEY, JSON.stringify(validForCache)).catch(() => {});
  }, [docs]);

  const isDocExpired = (doc?: ServerDoc): boolean => {
    if (!doc) return false;
    if (doc.status === 'expired' || doc.expiryState === 'expired') return true;
    if (doc.expiresAt && new Date(doc.expiresAt).getTime() <= Date.now()) return true;
    return false;
  };

  const rawRcCard = rcCheckResult?.details ?? kycStatus?.docCards?.rc ?? null;
  // Never bleed one vehicle's RC card onto a different vehicle,
  // while still showing the freshly verified card for the vehicle just checked (e.g. API Sathi sandbox dummy plate).
  const rcMatchesVehicle = Boolean(
    rawRcCard &&
      ((rcVerifiedForVehicleId && activeVehicleId && rcVerifiedForVehicleId === activeVehicleId) ||
        !activeVehicle?.registrationNumber ||
        !rawRcCard.regNo ||
        normalizePlate(rawRcCard.regNo) === normalizePlate(activeVehicle.registrationNumber) ||
        vehicles.length <= 1),
  );
  const persistedRcCard = rcMatchesVehicle ? rawRcCard : null;
  const persistedDlCard = dlCheckResult?.details ?? kycStatus?.docCards?.dl ?? null;
  const persistedAadhaarCard = kycStatus?.docCards?.aadhaar ?? null;

  const getDocExpiryInfo = (spec: DocSpec): { expired: boolean; label: string } => {
    const serverDoc = docsByType.get(spec.type);
    const cardDate =
      spec.type === 'rc'
        ? (persistedRcCard?.rcExpiryDate ?? persistedRcCard?.fitnessUpto)
        : spec.type === 'driving_licence'
          ? (persistedDlCard?.transportValidTo ?? persistedDlCard?.nonTransportValidTo)
          : spec.type === 'insurance'
            ? persistedRcCard?.insuranceUpto
            : spec.type === 'puc'
              ? persistedRcCard?.puccUpto
              : spec.type === 'permit'
                ? (persistedRcCard?.permitValidUpto ?? persistedRcCard?.nationalPermitUpto)
                : null;
    const rawDate = serverDoc?.expiresAt || cardDate || null;
    if (serverDoc?.status === 'expired' || serverDoc?.expiryState === 'expired') {
      return {
        expired: true,
        label: rawDate ? `Expired on ${formatDateShort(rawDate)}` : 'Expired — upload updated copy',
      };
    }
    if (rawDate && !isFutureDateLoose(rawDate)) {
      return { expired: true, label: `Expired on ${formatDateShort(rawDate)}` };
    }
    return { expired: false, label: '' };
  };

  const isDocLockedVerified = (spec: DocSpec): boolean => {
    // NEVER hide an expired or rejected document inside the VERIFIED section.
    if (getDocExpiryInfo(spec).expired) return false;
    const serverDoc = docsByType.get(spec.type);
    const st = String(serverDoc?.status ?? '').toLowerCase();
    if (st === 'rejected' || st === 'expired') return false;

    if (
      spec.type === 'rc' &&
      (Boolean(persistedRcCard) ||
        (rcMatchesVehicle && Boolean(kycStatus?.rcMasked)) ||
        (serverDoc && (st === 'approved' || st === 'verified') && !isDocExpired(serverDoc)))
    ) {
      return true;
    }
    if (
      spec.type === 'driving_licence' &&
      (dlCheckResult?.status === 'valid' || Boolean(persistedDlCard) || Boolean(kycStatus?.dlMasked))
    ) {
      return true;
    }
    if (spec.type === 'aadhaar' && Boolean(persistedAadhaarCard)) return true;
    if (spec.type === 'insurance' && isFutureDateLoose(persistedRcCard?.insuranceUpto)) return true;
    if (spec.type === 'puc' && isFutureDateLoose(persistedRcCard?.puccUpto)) return true;
    if (
      spec.type === 'permit' &&
      isFutureDateLoose(persistedRcCard?.permitValidUpto ?? persistedRcCard?.nationalPermitUpto)
    ) {
      return true;
    }
    if (!serverDoc) return false;
    return (st === 'approved' || st === 'verified') && !isDocExpired(serverDoc);
  };

  const isSpecSatisfied = (spec: DocSpec): boolean => {
    if (isDocLockedVerified(spec)) return true;
    const d = docsByType.get(spec.type);
    return Boolean(d && isSubmittedDocStatus(d.status) && !isDocExpired(d));
  };

  const handleVerifyRcNumber = async () => {
    const rcNumber = (docNumbers.rc || '').trim().toUpperCase();
    if (!rcNumber) {
      setError('Enter Vehicle RC number first.');
      return;
    }
    setError('');
    setRcChecking(true);
    try {
      const res = await api<{
        status: 'valid' | 'needs_review' | 'invalid';
        verified: boolean;
        provider: string;
        reasonCode?: string;
        details?: KycDocCards['rc'] | null;
      }>('/captain/kyc/verify-rc', {
        method: 'POST',
        body: { rcNumber },
      });
      setRcCheckResult(res);
      if (res.status === 'valid') {
        if (activeVehicleId) {
          setRcVerifiedForVehicleId(activeVehicleId);
          void SecureStore.setItemAsync(
            `kwiqdo_verified_rc_card_${activeVehicleId}`,
            JSON.stringify(res),
          ).catch(() => {});
        }
        void SecureStore.setItemAsync('kwiqdo_verified_rc_card', JSON.stringify(res)).catch(() => {});
        await Promise.all([
          qc.invalidateQueries({ queryKey: [...CAPTAIN_KYC_STATUS_QUERY_KEY] }),
          qc.invalidateQueries({ queryKey: ['rider-documents'] }),
          qc.invalidateQueries({ queryKey: ['rider-me'] }),
        ]);
        void refreshProfile();
        setError('');
      } else {
        setError(res.reasonCode || 'RC verification did not pass. Check the number and try again.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'RC_CHECK_FAILED';
      setError(msg);
      setRcCheckResult({
        status: 'needs_review',
        verified: false,
        provider: 'api',
        reasonCode: msg,
      });
    } finally {
      setRcChecking(false);
    }
  };

  const handleVerifyDlNumber = async () => {
    const dlNumber = (docNumbers.driving_licence || '').trim().toUpperCase();
    const dob = dlDob.trim();
    if (!dlNumber || !/^[0-3][0-9]\/[01][0-9]\/[12][0-9]{3}$/.test(dob)) {
      setError('Enter DL number and DOB as DD/MM/YYYY.');
      return;
    }
    setError('');
    setDlChecking(true);
    try {
      const res = await api<{
        status: 'valid' | 'needs_review' | 'invalid';
        verified: boolean;
        provider: string;
        reasonCode?: string;
        details?: KycDocCards['dl'] | null;
      }>('/captain/kyc/verify-dl', {
        method: 'POST',
        body: { dlNumber, dob },
      });
      setDlCheckResult(res);
      if (res.status === 'valid') {
        void SecureStore.setItemAsync('kwiqdo_verified_dl_card', JSON.stringify(res)).catch(() => {});
        await Promise.all([
          qc.invalidateQueries({ queryKey: [...CAPTAIN_KYC_STATUS_QUERY_KEY] }),
          qc.invalidateQueries({ queryKey: ['rider-documents'] }),
          qc.invalidateQueries({ queryKey: ['rider-me'] }),
        ]);
        void refreshProfile();
      }
    } catch (err) {
      setDlCheckResult({
        status: 'needs_review',
        verified: false,
        provider: 'api',
        reasonCode: err instanceof Error ? err.message : 'DL_CHECK_FAILED',
      });
    } finally {
      setDlChecking(false);
    }
  };

  const pickImage = async (type: string, useCamera: boolean) => {
    setError('');
    if (useCamera) {
      const cam = await ImagePicker.requestCameraPermissionsAsync();
      if (cam.status !== 'granted') {
        setError('Camera permission is required.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        quality: 0.75,
        allowsEditing: true,
        aspect: [4, 3],
      });
      if (!res.canceled && res.assets[0]?.uri) {
        setPickedUri((prev) => ({ ...prev, [type]: res.assets[0].uri }));
      }
      return;
    }
    const lib = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (lib.status !== 'granted') {
      setError('Photo library permission is required.');
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
    });
    if (!res.canceled && res.assets[0]?.uri) {
      setPickedUri((prev) => ({ ...prev, [type]: res.assets[0].uri }));
    }
  };

  const handleSubmitDoc = async (spec: DocSpec, textOnly = false) => {
    const uri = pickedUri[spec.type];
    if (!textOnly && !uri) {
      setError(`Add a photo for ${spec.label} first.`);
      return;
    }
    const num = (docNumbers[spec.type] || '').trim();
    if (spec.needsNumber && num.length < 3) {
      setError(`Enter a valid ${spec.label} number.`);
      return;
    }
    const expStr = (docExpiries[spec.type] || '').trim();
    if (spec.needsExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(expStr)) {
      setError(`Enter expiry as YYYY-MM-DD for ${spec.label}.`);
      return;
    }
    if (spec.needsExpiry && !isFutureDateString(expStr)) {
      setError(`${spec.label} expiry must be in the future.`);
      return;
    }

    setUploadingType(spec.type);
    setError('');
    try {
      let fileReference = `text-entry://${spec.type}/${encodeURIComponent(num.toUpperCase())}`;
      if (!textOnly && uri) {
        const form = new FormData();
        form.append('file', {
          uri,
          name: `${spec.type}_${Date.now()}.jpg`,
          type: 'image/jpeg',
        } as unknown as Blob);

        const uploaded = await uploadFile<{ fileReference: string }>('/rider/documents/upload', form);
        fileReference = uploaded.fileReference;
      }

      await api('/rider/documents', {
        method: 'POST',
        body: {
          type: spec.type,
          fileReference,
          ...(spec.needsNumber && num ? { number: num } : {}),
          ...(spec.needsExpiry && expStr ? { expiresAt: new Date(expStr).toISOString() } : {}),
          ...(activeVehicleId &&
          (spec.type === 'rc' || spec.type === 'insurance' || spec.type === 'puc' || spec.type === 'permit')
            ? { vehicleId: activeVehicleId }
            : {}),
        },
      });

      await Promise.all([
        qc.invalidateQueries({ queryKey: ['rider-documents'] }),
        qc.invalidateQueries({ queryKey: ['rider-me'] }),
      ]);
      const next = requiredSpecs.find((s) => s.type !== spec.type && !isSpecSatisfied(s));
      if (next) setExpandedType(next.type);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document submission failed');
    } finally {
      setUploadingType(null);
    }
  };

  const expiredSpecs = DOC_SPECS.filter((s) => s.required && getDocExpiryInfo(s).expired);

  const requiredSpecs = DOC_SPECS.filter((s) => s.required);
  const requiredSubmittedCount = requiredSpecs.filter(isSpecSatisfied).length;
  const allRequiredSubmitted = requiredSubmittedCount === requiredSpecs.length;
  const nextPending = requiredSpecs.find((s) => !isSpecSatisfied(s));
  const actionSpecs = DOC_SPECS.filter((s) => !isDocLockedVerified(s));
  const verifiedSpecs = DOC_SPECS.filter((s) => isDocLockedVerified(s));

  const getMaskedSummary = (spec: DocSpec): string => {
    const serverDoc = docsByType.get(spec.type);
    if (spec.type === 'rc') {
      return persistedRcCard?.regNo || kycStatus?.rcMasked || serverDoc?.numberMasked || 'Verified';
    }
    if (spec.type === 'driving_licence') {
      return persistedDlCard?.dlNumber || kycStatus?.dlMasked || serverDoc?.numberMasked || 'Verified';
    }
    if (spec.type === 'aadhaar') {
      return persistedAadhaarCard?.maskedAadhaar || serverDoc?.numberMasked || 'Verified';
    }
    if (spec.type === 'insurance') {
      return (
        persistedRcCard?.insurancePolicyNumber ||
        (persistedRcCard?.insuranceUpto ? `Valid till ${formatDateShort(persistedRcCard.insuranceUpto)}` : '') ||
        serverDoc?.numberMasked ||
        'Verified'
      );
    }
    if (spec.type === 'puc') {
      return (
        persistedRcCard?.puccNumber ||
        (persistedRcCard?.puccUpto ? `Valid till ${formatDateShort(persistedRcCard.puccUpto)}` : '') ||
        serverDoc?.numberMasked ||
        'Verified'
      );
    }
    if (spec.type === 'permit') {
      return (
        persistedRcCard?.permitNumber ||
        persistedRcCard?.nationalPermitNumber ||
        serverDoc?.numberMasked ||
        'Verified'
      );
    }
    return serverDoc?.numberMasked || 'Uploaded';
  };

  const renderPreviewModalContent = (spec: DocSpec) => {
    const serverDoc = docsByType.get(spec.type);
    const localUri = pickedUri[spec.type];
    const verified = isDocLockedVerified(spec);
    const docIdShort = serverDoc?.documentId ? serverDoc.documentId.slice(-10) : '';

    const metaRows = (
      <View style={styles.metaGrid}>
        <InfoRow label="Document ID" value={docIdShort ? `…${docIdShort}` : ''} />
        <InfoRow label="Status" value={verified ? 'Verified & Locked' : docStatusLabel(serverDoc?.status)} />
        <InfoRow label="Verified On" value={formatDateShort(serverDoc?.verifiedAt)} />
        <InfoRow label="Uploaded On" value={formatDateShort(serverDoc?.uploadedAt)} />
        <InfoRow label="Provider" value={serverDoc?.verificationProvider} />
        {serverDoc?.expiryState ? (
          <InfoRow
            label="Expiry State"
            value={
              serverDoc.daysUntilExpiry !== undefined
                ? `${serverDoc.expiryState} · ${serverDoc.daysUntilExpiry}d left`
                : serverDoc.expiryState
            }
          />
        ) : null}
        {serverDoc?.manualReview ? <InfoRow label="Review Mode" value="Manual review" /> : null}
        {serverDoc?.rejectionReason ? <InfoRow label="Note" value={serverDoc.rejectionReason} /> : null}
      </View>
    );

    if (spec.type === 'rc' && (persistedRcCard || kycStatus?.rcMasked)) {
      return (
        <View style={styles.previewCard}>
          <RcDocumentCard
            data={persistedRcCard ?? undefined}
            fallbackNumber={kycStatus?.rcMasked ?? serverDoc?.numberMasked}
          />
          {serverDoc ? metaRows : null}
        </View>
      );
    }
    if (spec.type === 'driving_licence' && (persistedDlCard || kycStatus?.dlMasked)) {
      return (
        <View style={styles.previewCard}>
          <DlDocumentCard
            data={persistedDlCard ?? undefined}
            fallbackNumber={kycStatus?.dlMasked ?? serverDoc?.numberMasked}
          />
          {serverDoc ? metaRows : null}
        </View>
      );
    }
    if (spec.type === 'aadhaar') {
      return (
        <View style={styles.previewCard}>
          <AadhaarDocumentCard
            data={
              persistedAadhaarCard ?? {
                maskedAadhaar: serverDoc?.numberMasked || docNumbers.aadhaar || 'XXXXXXXX----',
                status: verified ? 'VERIFIED' : docStatusLabel(serverDoc?.status),
              }
            }
          />
          {serverDoc ? metaRows : null}
          {localUri ? <Image source={{ uri: localUri }} style={styles.previewPhoto} contentFit="cover" /> : null}
        </View>
      );
    }
    if (spec.type === 'pan') {
      return (
        <View style={styles.previewCard}>
          <PanDocumentCard
            number={serverDoc?.numberMasked || docNumbers.pan}
            status={verified ? 'VERIFIED' : docStatusLabel(serverDoc?.status)}
            verifiedOn={formatDateShort(serverDoc?.verifiedAt)}
            provider={serverDoc?.verificationProvider}
          />
          {serverDoc ? metaRows : null}
          {localUri ? <Image source={{ uri: localUri }} style={styles.previewPhoto} contentFit="cover" /> : null}
        </View>
      );
    }
    if (spec.type === 'insurance') {
      return (
        <View style={styles.previewCard}>
          <InsuranceDocumentCard
            company={persistedRcCard?.insuranceCompany}
            policyNumber={persistedRcCard?.insurancePolicyNumber || serverDoc?.numberMasked || docNumbers.insurance}
            validUpto={formatDateShort(persistedRcCard?.insuranceUpto || serverDoc?.expiresAt || docExpiries.insurance)}
            regNo={persistedRcCard?.regNo || kycStatus?.rcMasked}
            status={verified ? 'VERIFIED' : docStatusLabel(serverDoc?.status)}
          />
          {serverDoc ? metaRows : null}
          {localUri ? <Image source={{ uri: localUri }} style={styles.previewPhoto} contentFit="cover" /> : null}
        </View>
      );
    }
    if (spec.type === 'puc') {
      return (
        <View style={styles.previewCard}>
          <PucDocumentCard
            puccNumber={persistedRcCard?.puccNumber || serverDoc?.numberMasked || docNumbers.puc}
            validUpto={formatDateShort(persistedRcCard?.puccUpto || serverDoc?.expiresAt || docExpiries.puc)}
            regNo={persistedRcCard?.regNo || kycStatus?.rcMasked}
            normsType={persistedRcCard?.normsType}
            status={verified ? 'VERIFIED' : docStatusLabel(serverDoc?.status)}
          />
          {serverDoc ? metaRows : null}
          {localUri ? <Image source={{ uri: localUri }} style={styles.previewPhoto} contentFit="cover" /> : null}
        </View>
      );
    }
    if (spec.type === 'permit') {
      return (
        <View style={styles.previewCard}>
          <PermitDocumentCard
            permitType={persistedRcCard?.permitType}
            permitNumber={
              persistedRcCard?.permitNumber ||
              persistedRcCard?.nationalPermitNumber ||
              serverDoc?.numberMasked ||
              docNumbers.permit
            }
            validUpto={formatDateShort(
              persistedRcCard?.permitValidUpto ||
                persistedRcCard?.nationalPermitUpto ||
                serverDoc?.expiresAt ||
                docExpiries.permit,
            )}
            region={persistedRcCard?.permitRegion}
            regNo={persistedRcCard?.regNo || kycStatus?.rcMasked}
            status={verified ? 'VERIFIED' : docStatusLabel(serverDoc?.status)}
          />
          {serverDoc ? metaRows : null}
          {localUri ? <Image source={{ uri: localUri }} style={styles.previewPhoto} contentFit="cover" /> : null}
        </View>
      );
    }
    if (spec.type === 'selfie') {
      return (
        <View style={styles.previewCard}>
          <SelfieRecordCard
            status={verified ? 'VERIFIED' : docStatusLabel(serverDoc?.status)}
            verifiedOn={formatDateShort(serverDoc?.verifiedAt)}
            provider={serverDoc?.verificationProvider}
          />
          {serverDoc ? metaRows : null}
          {localUri ? <Image source={{ uri: localUri }} style={styles.previewPhoto} contentFit="cover" /> : null}
        </View>
      );
    }

    return (
      <View style={styles.previewCard}>
        {/* Clean Hero Summary Strip */}
        <View style={[styles.previewHero, !verified && styles.previewHeroMuted]}>
          <View style={styles.previewHeroTop}>
            <View style={[styles.previewBadge, !verified && styles.previewBadgeMuted]}>
              <CheckCircle2 color={verified ? ACCENT : INK_MUTED} size={13} strokeWidth={2.5} />
              <Text style={[styles.previewBadgeText, !verified && { color: INK_MUTED }]}>
                {verified ? 'VERIFIED' : docStatusLabel(serverDoc?.status)}
              </Text>
            </View>
            <Text style={styles.previewCardType}>{spec.type.replace(/_/g, ' ').toUpperCase()}</Text>
          </View>
          <Text style={styles.previewHeroNumber} numberOfLines={1}>
            {getMaskedSummary(spec)}
          </Text>
        </View>

        <View style={styles.metaGrid}>
          <InfoRow label="Number" value={serverDoc?.numberMasked || docNumbers[spec.type]} />
          {spec.needsExpiry ? (
            <InfoRow label="Valid Upto" value={formatDateShort(serverDoc?.expiresAt || docExpiries[spec.type])} />
          ) : null}
        </View>

        {serverDoc ? metaRows : null}

        {localUri ? (
          <Image source={{ uri: localUri }} style={styles.previewPhoto} contentFit="cover" />
        ) : null}
      </View>
    );
  };

  const renderActionRow = (spec: DocSpec) => {
    const serverDoc = docsByType.get(spec.type);
    const isOpen = expandedType === spec.type;
    const isBusy = uploadingType === spec.type;
    const expiryInfo = getDocExpiryInfo(spec);
    const status = expiryInfo.expired ? 'EXPIRED' : docStatusLabel(serverDoc?.status);
    const submitted = Boolean(
      serverDoc && isSubmittedDocStatus(serverDoc.status) && !isDocExpired(serverDoc) && !expiryInfo.expired,
    );
    const draftExpiry = (docExpiries[spec.type] || '').trim();
    const expiryFormatErr =
      draftExpiry.length > 0 && draftExpiry.length < 10
        ? 'Enter 8 digits (YYYYMMDD → YYYY-MM-DD)'
        : draftExpiry.length === 10 && !/^\d{4}-\d{2}-\d{2}$/.test(draftExpiry)
          ? 'Use valid date format YYYY-MM-DD'
          : draftExpiry.length === 10 && !isFutureDateString(draftExpiry)
            ? 'Expiry date must be in the future'
            : '';
    const expiryOk = draftExpiry.length === 10 && !expiryFormatErr;
    const supportsModeToggle = spec.needsNumber;
    const mode = getDocMode(spec.type);
    const preview = pickedUri[spec.type];

    return (
      <View key={spec.type} style={[styles.docCard, isOpen && styles.docCardOpen, expiryInfo.expired && styles.docCardExpired]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            setExpandedType(isOpen ? '' : spec.type);
          }}
          style={styles.docHead}
        >
          <View style={[styles.docIcon, submitted && styles.docIconOk, expiryInfo.expired && styles.docIconErr]}>
            {submitted ? (
              <CheckCircle2 color={ACCENT} size={16} strokeWidth={2.4} />
            ) : (
              <FileText color={expiryInfo.expired ? '#B91C1C' : INK_MUTED} size={16} strokeWidth={2} />
            )}
          </View>
          <View style={styles.docHeadCopy}>
            <Text style={styles.docTitle}>
              {spec.label}
              {spec.required ? '' : ' (Opt)'}
            </Text>
            <Text
              style={[styles.docSub, expiryInfo.expired && styles.rejectText]}
              numberOfLines={1}
            >
              {expiryInfo.expired
                ? expiryInfo.label
                : serverDoc?.numberMasked || spec.hint || status}
            </Text>
          </View>
          <View
            style={[
              styles.statusPill,
              submitted && styles.statusPillOk,
              expiryInfo.expired && styles.statusPillErr,
            ]}
          >
            <Text
              style={[
                styles.statusText,
                submitted && styles.statusTextOk,
                expiryInfo.expired && styles.statusTextErr,
              ]}
            >
              {status}
            </Text>
          </View>
          {expiryInfo.expired ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Re-upload ${spec.label}`}
              hitSlop={6}
              onPress={(e) => {
                e.stopPropagation();
                void Haptics.selectionAsync().catch(() => undefined);
                setDocMode(spec.type, 'image');
                setExpandedType(spec.type);
              }}
              style={({ pressed }) => [styles.reuploadBtn, pressed && styles.pressed]}
            >
              <Upload color="#B91C1C" size={12} strokeWidth={2.5} />
              <Text style={styles.reuploadBtnText}>Re-upload</Text>
            </Pressable>
          ) : null}
          {submitted || preview ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Preview ${spec.label}`}
              hitSlop={8}
              onPress={(e) => {
                e.stopPropagation();
                void Haptics.selectionAsync().catch(() => undefined);
                setPreviewSpec(spec);
              }}
              style={styles.eyeBtn}
            >
              <Eye color={ACCENT} size={16} strokeWidth={2.2} />
            </Pressable>
          ) : null}
          {isOpen ? (
            <ChevronUp color={INK_MUTED} size={16} />
          ) : (
            <ChevronDown color={INK_MUTED} size={16} />
          )}
        </Pressable>

        {isOpen ? (
          <View style={styles.docBody}>
            {serverDoc?.rejectionReason ? (
              <Text style={styles.rejectText}>{serverDoc.rejectionReason}</Text>
            ) : null}

            {supportsModeToggle ? (
              <View style={styles.modeRow}>
                {(['number', 'image'] as const).map((m) => {
                  const active = mode === m;
                  return (
                    <Pressable
                      key={m}
                      onPress={() => setDocMode(spec.type, m)}
                      style={[styles.modeChip, active && styles.modeChipActive]}
                    >
                      <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                        {m === 'number' ? 'Number / Text' : 'Upload Photo'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {spec.type === 'rc' && mode === 'number' ? (
              <View style={styles.formStack}>
                <TextInput
                  style={styles.input}
                  placeholder={spec.placeholderNum}
                  placeholderTextColor="#94A39B"
                  autoCapitalize="characters"
                  value={docNumbers.rc || ''}
                  onChangeText={(v) => setDocNumbers((prev) => ({ ...prev, rc: v }))}
                />
                {rcCheckResult?.reasonCode && rcCheckResult.status !== 'valid' ? (
                  <Text style={styles.rejectText}>{rcCheckResult.reasonCode}</Text>
                ) : null}
                <Pressable
                  disabled={rcChecking}
                  onPress={() => void handleVerifyRcNumber()}
                  style={[styles.actionBtn, rcChecking && styles.btnDisabled]}
                >
                  {rcChecking ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.actionBtnText}>Verify RC Instantly</Text>
                  )}
                </Pressable>
              </View>
            ) : spec.type === 'driving_licence' && mode === 'number' ? (
              <View style={styles.formStack}>
                <TextInput
                  style={styles.input}
                  placeholder={spec.placeholderNum}
                  placeholderTextColor="#94A39B"
                  autoCapitalize="characters"
                  value={docNumbers.driving_licence || ''}
                  onChangeText={(v) => setDocNumbers((prev) => ({ ...prev, driving_licence: v }))}
                />
                <TextInput
                  style={styles.input}
                  placeholder="DOB: 15011990 → 15/01/1990"
                  placeholderTextColor="#94A39B"
                  keyboardType="number-pad"
                  maxLength={10}
                  value={dlDob}
                  onChangeText={(v) => setDlDob(formatDobInput(v))}
                />
                {dlCheckResult?.reasonCode && dlCheckResult.status !== 'valid' ? (
                  <Text style={styles.rejectText}>{dlCheckResult.reasonCode}</Text>
                ) : null}
                <Pressable
                  disabled={dlChecking}
                  onPress={() => void handleVerifyDlNumber()}
                  style={[styles.actionBtn, dlChecking && styles.btnDisabled]}
                >
                  {dlChecking ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.actionBtnText}>Verify DL Instantly</Text>
                  )}
                </Pressable>
              </View>
            ) : supportsModeToggle && mode === 'number' ? (
              <View style={styles.formStack}>
                <TextInput
                  style={styles.input}
                  placeholder={spec.placeholderNum || 'Document number'}
                  placeholderTextColor="#94A39B"
                  autoCapitalize="characters"
                  value={docNumbers[spec.type] || ''}
                  onChangeText={(v) =>
                    setDocNumbers((prev) => ({ ...prev, [spec.type]: v }))
                  }
                />
                {spec.needsExpiry ? (
                  <>
                    <TextInput
                      style={[
                        styles.input,
                        Boolean(expiryFormatErr) && styles.inputErr,
                        expiryOk && styles.inputOk,
                      ]}
                      placeholder="Expiry: 20280520 → 2028-05-20"
                      placeholderTextColor="#94A39B"
                      keyboardType="number-pad"
                      maxLength={10}
                      value={docExpiries[spec.type] || ''}
                      onChangeText={(v) =>
                        setDocExpiries((prev) => ({ ...prev, [spec.type]: formatIsoDateInput(v) }))
                      }
                    />
                    {expiryFormatErr ? (
                      <Text style={styles.rejectText}>{expiryFormatErr}</Text>
                    ) : expiryOk ? (
                      <Text style={styles.validText}>Valid future expiry date ✓</Text>
                    ) : null}
                  </>
                ) : null}
                <Pressable
                  disabled={isBusy || Boolean(spec.needsExpiry && expiryFormatErr)}
                  onPress={() => void handleSubmitDoc(spec, true)}
                  style={[
                    styles.actionBtn,
                    (isBusy || Boolean(spec.needsExpiry && expiryFormatErr)) && styles.btnDisabled,
                  ]}
                >
                  {isBusy ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.actionBtnText}>Submit {spec.label} Number</Text>
                  )}
                </Pressable>
              </View>
            ) : (
              <View style={styles.formStack}>
                {spec.needsNumber ? (
                  <TextInput
                    style={styles.input}
                    placeholder={spec.placeholderNum || 'Document number'}
                    placeholderTextColor="#94A39B"
                    autoCapitalize="characters"
                    value={docNumbers[spec.type] || ''}
                    onChangeText={(v) =>
                      setDocNumbers((prev) => ({ ...prev, [spec.type]: v }))
                    }
                  />
                ) : null}
                {spec.needsExpiry ? (
                  <TextInput
                    style={styles.input}
                    placeholder="Expiry: 20280520 → 2028-05-20"
                    placeholderTextColor="#94A39B"
                    keyboardType="number-pad"
                    maxLength={10}
                    value={docExpiries[spec.type] || ''}
                    onChangeText={(v) =>
                      setDocExpiries((prev) => ({ ...prev, [spec.type]: formatIsoDateInput(v) }))
                    }
                  />
                ) : null}

                <View style={styles.pickRow}>
                  <Pressable
                    onPress={() => void pickImage(spec.type, true)}
                    style={styles.pickBtn}
                  >
                    <Camera color={ACCENT} size={15} strokeWidth={2.2} />
                    <Text style={styles.pickBtnText}>Camera</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void pickImage(spec.type, false)}
                    style={styles.pickBtn}
                  >
                    <ImagePlus color={ACCENT} size={15} strokeWidth={2.2} />
                    <Text style={styles.pickBtnText}>Gallery</Text>
                  </Pressable>
                </View>

                {preview ? (
                  <Image source={{ uri: preview }} style={styles.thumb} contentFit="cover" />
                ) : null}

                <Pressable
                  disabled={isBusy}
                  onPress={() => void handleSubmitDoc(spec)}
                  style={[styles.actionBtn, isBusy && styles.btnDisabled]}
                >
                  {isBusy ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <>
                      <Upload color="#FFFFFF" size={14} strokeWidth={2.4} />
                      <Text style={styles.actionBtnText}>
                        {expiryInfo.expired ? `Re-upload ${spec.label}` : `Upload ${spec.label}`}
                      </Text>
                    </>
                  )}
                </Pressable>
              </View>
            )}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <OnboardingStepper
        currentStep={3}
        title="Documents"
        subtitle={`${requiredSubmittedCount}/${requiredSpecs.length} required done`}
      />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
        >
          {activeVehicle ? (
            <View style={styles.vehicleBannerWrap}>
              <View style={styles.vehicleBannerHead}>
                <Text style={styles.vehicleBannerEyebrow}>
                  VEHICLE DOCS ({vehicles.length})
                </Text>
                <Pressable hitSlop={8} onPress={() => router.push('/vehicles')}>
                  <Text style={styles.vehicleBannerAction}>Manage →</Text>
                </Pressable>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}
              >
                {vehicles.map((v) => {
                  const selected = v.vehicleId === activeVehicleId;
                  return (
                    <Pressable
                      key={v.vehicleId}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setSelectedVehicleId(v.vehicleId);
                      }}
                      style={[
                        styles.vehChip,
                        selected && styles.vehChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.vehChipText,
                          selected && styles.vehChipTextActive,
                        ]}
                        numberOfLines={1}
                      >
                        {(v.vehicleClass || 'Vehicle').replace(/_/g, ' ')}
                        {v.registrationNumber ? ` · ${v.registrationNumber}` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          {/* Compact Progress Summary */}
          <View style={styles.summaryStrip}>
            <View style={styles.summaryHead}>
              <Text style={styles.summaryLabel}>
                {allRequiredSubmitted
                  ? 'All required docs ready'
                  : nextPending
                    ? `Next: ${nextPending.label}`
                    : 'Progress'}
              </Text>
              <Text style={styles.summaryCount}>
                {requiredSubmittedCount}/{requiredSpecs.length}
              </Text>
            </View>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${Math.round(
                      (requiredSubmittedCount / Math.max(1, requiredSpecs.length)) * 100,
                    )}%`,
                  },
                ]}
              />
            </View>
          </View>

          {expiredSpecs.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setExpandedType(expiredSpecs[0].type)}
              style={styles.errorBox}
            >
              <Text style={styles.errorTitle}>
                Expired doc(s) blocking Go Online ({expiredSpecs.length})
              </Text>
              <Text style={styles.errorText}>
                {expiredSpecs
                  .map((s) => `${s.label} (${getDocExpiryInfo(s).label})`)
                  .join(' · ')}
              </Text>
            </Pressable>
          ) : null}

          {error ? (
            <View style={styles.errorBox} accessibilityRole="alert">
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {isLoading ? (
            <View style={{ gap: 8 }}>
              <SkeletonBlock width="100%" height={56} borderRadius={14} />
              <SkeletonBlock width="100%" height={56} borderRadius={14} />
              <SkeletonBlock width="100%" height={56} borderRadius={14} />
            </View>
          ) : (
            <>
              {actionSpecs.length > 0 ? (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>ACTION NEEDED ({actionSpecs.length})</Text>
                  {actionSpecs.map(renderActionRow)}
                </View>
              ) : null}

              {verifiedSpecs.length > 0 ? (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>VERIFIED ({verifiedSpecs.length})</Text>
                  <View style={styles.verifiedGrid}>
                    {verifiedSpecs.map((spec) => {
                      const serverDoc = docsByType.get(spec.type);
                      const verifiedOn = formatDateShort(serverDoc?.verifiedAt);
                      const expiryRaw =
                        spec.type === 'insurance'
                          ? persistedRcCard?.insuranceUpto || serverDoc?.expiresAt
                          : spec.type === 'puc'
                            ? persistedRcCard?.puccUpto || serverDoc?.expiresAt
                            : spec.type === 'permit'
                              ? persistedRcCard?.permitValidUpto ||
                                persistedRcCard?.nationalPermitUpto ||
                                serverDoc?.expiresAt
                              : serverDoc?.expiresAt;
                      const expiryText = expiryRaw ? formatDateShort(expiryRaw) : '';
                      const subMeta =
                        expiryText && expiryText !== '—'
                          ? `Exp ${expiryText}`
                          : verifiedOn !== '—'
                            ? `On ${verifiedOn}`
                            : 'Locked · Verified';

                      return (
                        <Pressable
                          key={spec.type}
                          accessibilityRole="button"
                          accessibilityLabel={`Preview ${spec.label}`}
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined);
                            setPreviewSpec(spec);
                          }}
                          style={({ pressed }) => [styles.smartCard, pressed && styles.pressed]}
                        >
                          <View style={styles.smartCardAccent} />
                          <View style={styles.smartCardTop}>
                            <View style={styles.smartCardIcon}>
                              <CheckCircle2 color={ACCENT} size={15} strokeWidth={2.5} />
                            </View>
                            <View style={styles.smartCardTitleWrap}>
                              <Text style={styles.smartCardTitle} numberOfLines={1}>
                                {spec.label}
                              </Text>
                              <Text style={styles.smartCardStatus}>VERIFIED</Text>
                            </View>
                            <View style={styles.smartEyeBtn}>
                              <Eye color={ACCENT} size={14} strokeWidth={2.3} />
                            </View>
                          </View>

                          <View style={styles.smartCardFooter}>
                            <Text style={styles.smartCardNum} numberOfLines={1}>
                              {getMaskedSummary(spec)}
                            </Text>
                            <Text style={styles.smartCardMeta} numberOfLines={1}>
                              {subMeta}
                            </Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </>
          )}

          <Pressable
            accessibilityRole="button"
            disabled={!allRequiredSubmitted}
            onPress={() => router.push('/kyc')}
            style={({ pressed }) => [
              styles.primaryBtn,
              !allRequiredSubmitted && styles.btnDisabled,
              pressed && allRequiredSubmitted && { opacity: 0.9 },
            ]}
          >
            <Text style={styles.primaryBtnText}>
              {allRequiredSubmitted
                ? 'Continue to KYC Review'
                : `Complete ${requiredSpecs.length - requiredSubmittedCount} more doc(s)`}
            </Text>
            <ArrowRight color="#FFFFFF" size={16} strokeWidth={2.4} />
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Document Preview Bottom-Sheet Modal */}
      <Modal
        visible={Boolean(previewSpec)}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setPreviewSpec(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPreviewSpec(null)} />
          <View style={styles.modalSheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{previewSpec?.label ?? 'Document'}</Text>
              <Pressable
                accessibilityRole="button"
                hitSlop={10}
                onPress={() => setPreviewSpec(null)}
                style={styles.closeBtn}
              >
                <X color={INK} size={18} strokeWidth={2.3} />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.modalBody}>
              {previewSpec ? renderPreviewModalContent(previewSpec) : null}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPreviewSpec(null)}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
            >
              <Text style={styles.actionBtnText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F4F7F5' },
  flex: { flex: 1 },
  scroll: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 28,
    gap: 10,
  },
  vehicleBannerWrap: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 10,
    gap: 7,
  },
  vehicleBannerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  vehicleBannerEyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    color: INK_MUTED,
    letterSpacing: 0.7,
  },
  vehicleBannerAction: { fontFamily: fonts.bold, fontSize: 12, color: ACCENT },
  vehChip: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#DDE5E0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vehChipActive: {
    backgroundColor: '#EBF5F0',
    borderColor: ACCENT,
  },
  vehChipText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: INK_MUTED,
  },
  vehChipTextActive: {
    color: ACCENT,
  },
  summaryStrip: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    gap: 7,
  },
  summaryHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  summaryLabel: { fontFamily: fonts.bold, fontSize: 12.5, color: INK },
  summaryCount: { fontFamily: fonts.extrabold, fontSize: 12.5, color: ACCENT },
  progressTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: '#E8EEEA',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 3, backgroundColor: ACCENT },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 11,
    padding: 10,
  },
  errorTitle: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#991B1B', marginBottom: 2 },
  errorText: { fontFamily: fonts.semibold, fontSize: 12, color: '#B91C1C' },
  docCardExpired: { borderColor: '#FCA5A5' },
  docIconErr: { backgroundColor: '#FEF2F2' },
  statusPillErr: { backgroundColor: '#FEF2F2' },
  statusTextErr: { color: '#B91C1C' },
  inputErr: { borderColor: '#EF4444', backgroundColor: '#FEF2F2' },
  inputOk: { borderColor: '#10B981', backgroundColor: '#F0FDF4' },
  validText: { fontFamily: fonts.semibold, fontSize: 11.5, color: '#047857' },
  section: { gap: 8 },
  sectionLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: INK_MUTED,
    letterSpacing: 0.9,
    paddingHorizontal: 2,
  },
  docCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    overflow: 'hidden',
  },
  docCardOpen: { borderColor: '#BFE0CE' },
  docHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  docIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#F2F5F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docIconOk: { backgroundColor: '#EBF5F0' },
  docIconOkWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#EBF5F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docHeadCopy: { flex: 1, gap: 1 },
  docTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: INK },
  docSub: { fontFamily: fonts.medium, fontSize: 11.5, color: INK_MUTED },
  statusPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: '#F2F5F3',
  },
  statusPillOk: { backgroundColor: '#EBF5F0' },
  statusText: { fontFamily: fonts.extrabold, fontSize: 9.5, color: INK_MUTED },
  statusTextOk: { color: ACCENT },
  eyeBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#EBF5F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reuploadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: radii.full,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  reuploadBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#B91C1C',
  },
  docBody: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    paddingTop: 4,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#EEF2EF',
  },
  modeRow: {
    flexDirection: 'row',
    backgroundColor: '#F2F5F3',
    borderRadius: 9,
    padding: 3,
    gap: 3,
  },
  modeChip: {
    flex: 1,
    height: 32,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeChipActive: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#DDE5E0' },
  modeChipText: { fontFamily: fonts.bold, fontSize: 12, color: INK_MUTED },
  modeChipTextActive: { color: ACCENT },
  formStack: { gap: 8 },
  input: {
    height: 44,
    borderRadius: 11,
    borderWidth: 1.25,
    borderColor: '#DDE5E0',
    backgroundColor: '#F6F8F7',
    paddingHorizontal: 12,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: INK,
  },
  pickRow: { flexDirection: 'row', gap: 8 },
  pickBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1.25,
    borderColor: '#BFE0CE',
    backgroundColor: '#EBF5F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pickBtnText: { fontFamily: fonts.bold, fontSize: 12.5, color: ACCENT },
  thumb: { width: '100%', height: 120, borderRadius: 10, backgroundColor: '#F2F5F3' },
  rejectText: { fontFamily: fonts.semibold, fontSize: 11.5, color: '#B91C1C' },
  actionBtn: {
    height: 44,
    borderRadius: 11,
    backgroundColor: ACCENT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  actionBtnText: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#FFFFFF' },
  verifiedGrid: {
    gap: 8,
  },
  smartCard: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#CFE3D7',
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 8,
    shadowColor: '#005D42',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  smartCardAccent: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
    backgroundColor: ACCENT,
  },
  smartCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingLeft: 2,
  },
  smartCardIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#EBF5F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  smartCardTitleWrap: {
    flex: 1,
    gap: 1,
  },
  smartCardTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    color: INK,
  },
  smartCardStatus: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    color: ACCENT,
    letterSpacing: 0.8,
  },
  smartEyeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  smartCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingLeft: 2,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#EEF4F0',
  },
  smartCardNum: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: INK,
    fontVariant: ['tabular-nums'],
  },
  smartCardMeta: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: INK_MUTED,
  },
  primaryBtn: {
    backgroundColor: ACCENT,
    borderRadius: 12,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  btnDisabled: { opacity: 0.45 },
  primaryBtnText: { fontFamily: fonts.extrabold, fontSize: 14, color: '#FFFFFF' },
  pressed: { opacity: 0.82 },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(4,20,14,0.52)',
  },
  modalSheet: {
    maxHeight: '82%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 30 : 18,
    gap: 12,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6DFDA',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 17, color: INK },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F2F5F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: { gap: 10, paddingBottom: 10 },
  previewCard: {
    gap: 10,
  },
  previewHero: {
    backgroundColor: '#EBF5F0',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#BFE0CE',
    padding: 14,
    gap: 8,
  },
  previewHeroMuted: {
    backgroundColor: '#F4F7F5',
    borderColor: '#DDE5E0',
  },
  previewHeroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  previewHeroNumber: {
    fontFamily: fonts.extrabold,
    fontSize: 18,
    color: INK,
    letterSpacing: 0.3,
    fontVariant: ['tabular-nums'],
  },
  previewBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  previewBadgeMuted: {
    borderColor: '#DDE5E0',
  },
  previewBadgeText: { fontFamily: fonts.extrabold, fontSize: 10, color: ACCENT, letterSpacing: 0.6 },
  previewCardType: { fontFamily: fonts.bold, fontSize: 10.5, color: INK_MUTED, letterSpacing: 0.9 },
  metaGrid: {
    backgroundColor: '#F7FAF8',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 7,
  },
  infoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  infoLabel: { fontFamily: fonts.semibold, fontSize: 12, color: INK_MUTED },
  infoValue: { flex: 1, textAlign: 'right', fontFamily: fonts.bold, fontSize: 12.5, color: INK },
  previewPhoto: {
    width: '100%',
    height: 180,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DDE5E0',
    backgroundColor: '#E8EEEA',
  },
});
