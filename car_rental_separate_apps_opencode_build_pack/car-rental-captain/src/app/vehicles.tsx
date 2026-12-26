import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bike,
  Car,
  CheckCircle2,
  Clock,
  Package,
  Plus,
  RefreshCw,
  Search,
  Snowflake,
  Truck,
  X,
} from 'lucide-react-native';
import { memo, useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { OnboardingStepper } from '../components/OnboardingStepper';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { ASSETS_3D, getVehicle3DAsset, type Vehicle3DKey } from '../constants/assets3d';
import { colors, fonts, spacing } from '../theme/tokens';

const p = colors.light;

type VehicleRow = {
  vehicleId: string;
  vehicleClass: string;
  registrationNumber: string;
  seats?: number;
  isAC?: boolean;
  capacityKg?: number;
  capacityCbm?: number;
  make?: string;
  model?: string;
  active?: boolean;
};

type RiderDoc = {
  type: string;
  status: string;
  vehicleId?: string;
  expiresAt?: string;
};

type DocChipState = 'approved' | 'pending' | 'missing';

type VehicleDocSummary = {
  rc: DocChipState;
  insurance: DocChipState;
  puc: DocChipState;
  allApproved: boolean;
  needsAction: boolean;
};

type ClassOption = {
  id: string;
  label: string;
  mode: 'passenger' | 'delivery';
  defaultSeats?: number;
  defaultAc?: boolean;
  defaultKg?: number;
  defaultCbm?: number;
};

type ListFilter = 'all' | 'passenger' | 'delivery';

const VEHICLE_CLASSES: ClassOption[] = [
  { id: 'SCOOTY', label: 'Scooty', mode: 'passenger', defaultSeats: 1, defaultAc: false },
  { id: 'BIKE_LITE', label: 'Bike Lite', mode: 'passenger', defaultSeats: 1, defaultAc: false },
  { id: 'BIKE', label: 'Bike Taxi', mode: 'passenger', defaultSeats: 1, defaultAc: false },
  { id: 'E_AUTO', label: 'E-Auto', mode: 'passenger', defaultSeats: 3, defaultAc: false },
  { id: 'AUTO', label: 'Auto', mode: 'passenger', defaultSeats: 3, defaultAc: false },
  { id: 'CAB_ECONOMY', label: 'Cab Eco', mode: 'passenger', defaultSeats: 4, defaultAc: false },
  { id: 'CAB_MINI', label: 'Cab Mini', mode: 'passenger', defaultSeats: 4, defaultAc: true },
  { id: 'CAB_PRIME', label: 'Cab Prime', mode: 'passenger', defaultSeats: 4, defaultAc: true },
  { id: 'CAB_SUV', label: 'Cab SUV', mode: 'passenger', defaultSeats: 6, defaultAc: true },
  { id: 'TWO_WHEELER', label: 'Parcel 2W', mode: 'delivery', defaultKg: 20, defaultCbm: 0.15 },
  { id: 'MINI_TRUCK', label: 'Mini Truck', mode: 'delivery', defaultKg: 750, defaultCbm: 2.5 },
];

const TWO_WHEELER_CLASSES = new Set(['SCOOTY', 'BIKE_LITE', 'BIKE', 'TWO_WHEELER']);
const DELIVERY_CLASSES = new Set(['TWO_WHEELER', 'MINI_TRUCK']);
const CLASS_LABELS = Object.fromEntries(VEHICLE_CLASSES.map((c) => [c.id, c.label]));
const LIST_FILTERS: { id: ListFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'passenger', label: 'Rides' },
  { id: 'delivery', label: 'Parcel' },
];

function docStateFor(
  docs: RiderDoc[],
  docType: 'rc' | 'insurance' | 'puc',
  vehicleId: string,
  totalVehicles: number,
): DocChipState {
  const matches = docs.filter((d) => {
    if (d.type !== docType) return false;
    if (d.vehicleId) return d.vehicleId === vehicleId;
    return totalVehicles <= 1;
  });
  let sawPending = false;
  for (const d of matches) {
    if (d.expiresAt && new Date(d.expiresAt).getTime() <= Date.now()) continue;
    const st = String(d.status || '').toLowerCase();
    if (st === 'approved' || st === 'verified') return 'approved';
    if (st === 'pending' || st === 'under_review') sawPending = true;
  }
  return sawPending ? 'pending' : 'missing';
}

function formatPlateDisplay(raw: string): string {
  const clean = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const m = clean.match(/^([A-Z]{2})(\d{2})([A-Z]{1,3})(\d{1,4})$/);
  if (m) return `${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
  return clean;
}

const DocChip = memo(function DocChip({
  label,
  state,
}: {
  label: string;
  state: DocChipState;
}) {
  return (
    <View
      style={[
        styles.docChip,
        state === 'approved'
          ? styles.docChipOk
          : state === 'pending'
            ? styles.docChipPending
            : styles.docChipMissing,
      ]}
    >
      {state === 'approved' ? (
        <CheckCircle2 color={p.primary} size={10} strokeWidth={2.6} />
      ) : state === 'pending' ? (
        <Clock color="#B45309" size={10} strokeWidth={2.4} />
      ) : (
        <AlertCircle color="#B91C1C" size={10} strokeWidth={2.4} />
      )}
      <Text
        style={[
          styles.docChipText,
          state === 'approved'
            ? styles.docChipTextOk
            : state === 'pending'
              ? styles.docChipTextPending
              : styles.docChipTextMissing,
        ]}
      >
        {label}
      </Text>
    </View>
  );
});

const VehicleCard = memo(function VehicleCard({
  vehicle,
  isActive,
  docs,
  activating,
  docsError,
  onActivate,
  onUploadDocs,
}: {
  vehicle: VehicleRow;
  isActive: boolean;
  docs: VehicleDocSummary;
  activating: boolean;
  docsError: boolean;
  onActivate: (vehicleId: string) => void;
  onUploadDocs: (vehicleId: string) => void;
}) {
  const isDelivery = DELIVERY_CLASSES.has(vehicle.vehicleClass);
  const subParts = [
    CLASS_LABELS[vehicle.vehicleClass] ?? vehicle.vehicleClass.replace(/_/g, ' '),
    [vehicle.make, vehicle.model].filter(Boolean).join(' '),
    !isDelivery && vehicle.seats ? `${vehicle.seats} seat${vehicle.seats === 1 ? '' : 's'}` : '',
    !isDelivery && vehicle.isAC ? 'AC' : '',
    isDelivery && vehicle.capacityKg ? `${vehicle.capacityKg} kg` : '',
  ].filter(Boolean);

  return (
    <Animated.View
      entering={FadeIn.duration(160)}
      style={[styles.vehicleRow, isActive && styles.vehicleRowActive]}
    >
      <View style={styles.vehicleTop}>
        <View style={styles.vehicleIconWrap}>
          {vehicle.vehicleClass in ASSETS_3D.vehicles ? (
            <Image
              source={getVehicle3DAsset(vehicle.vehicleClass as Vehicle3DKey)}
              style={styles.vehicleArt}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
          ) : TWO_WHEELER_CLASSES.has(vehicle.vehicleClass) ? (
            <Bike color={p.primary} size={18} strokeWidth={2.2} />
          ) : vehicle.vehicleClass === 'MINI_TRUCK' ? (
            <Truck color={p.primary} size={18} strokeWidth={2.2} />
          ) : (
            <Car color={p.primary} size={18} strokeWidth={2.2} />
          )}
        </View>

        <View style={styles.vehicleMeta}>
          <Text style={styles.vehicleReg} numberOfLines={1}>
            {formatPlateDisplay(vehicle.registrationNumber)}
          </Text>
          <Text style={styles.vehicleSub} numberOfLines={1}>
            {subParts.join(' · ')}
          </Text>
        </View>

        {isActive ? (
          <View style={styles.activePill}>
            <CheckCircle2 color={p.primary} size={12} strokeWidth={2.6} />
            <Text style={styles.activePillText}>Active</Text>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            disabled={activating}
            onPress={() => onActivate(vehicle.vehicleId)}
            style={({ pressed }) => [styles.activateBtn, pressed && styles.pressed]}
          >
            <Text style={styles.activateBtnText}>{activating ? 'Saving…' : 'Set Active'}</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.docBar}>
        {docsError ? (
          <Text style={styles.docErrText}>Could not load doc status</Text>
        ) : (
          <View style={styles.docChips}>
            <DocChip label="RC" state={docs.rc} />
            <DocChip label="INS" state={docs.insurance} />
            <DocChip label="PUC" state={docs.puc} />
          </View>
        )}
        {docs.needsAction || docsError ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => onUploadDocs(vehicle.vehicleId)}
          >
            <Text style={styles.uploadLink}>Upload →</Text>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
});

export default function CaptainVehiclesScreen() {
  const qc = useQueryClient();
  const [selectedClass, setSelectedClass] = useState<ClassOption>(VEHICLE_CLASSES[6]);
  const [regNumber, setRegNumber] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [seats, setSeats] = useState('4');
  const [isAC, setIsAC] = useState(true);
  const [capacityKg, setCapacityKg] = useState('25');
  const [capacityCbm, setCapacityCbm] = useState('0.2');
  const [formOpen, setFormOpen] = useState<boolean | null>(null);
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  const [searchText, setSearchText] = useState('');
  const [busy, setBusy] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const vehiclesQuery = useQuery<VehicleRow[]>({
    queryKey: ['rider-vehicles'],
    queryFn: () => api<VehicleRow[]>('/rider/vehicles'),
    staleTime: 15_000,
  });

  const docsQuery = useQuery<RiderDoc[]>({
    queryKey: ['rider-documents'],
    queryFn: () => api<RiderDoc[]>('/rider/documents'),
    staleTime: 15_000,
  });

  const riderMeQuery = useQuery<{
    activeVehicleId?: string;
    kycStatus?: string;
    onboarding?: { kycComplete?: boolean; documentsComplete?: boolean };
  }>({
    queryKey: ['rider-me'],
    queryFn: () => api('/rider/me'),
    staleTime: 15_000,
  });

  const vehicles = vehiclesQuery.data ?? [];
  const riderDocs = docsQuery.data ?? [];
  const riderMe = riderMeQuery.data;
  const showOnboarding =
    !vehiclesQuery.isLoading &&
    (vehicles.length === 0 ||
      (riderMe?.onboarding ? !riderMe.onboarding.kycComplete : false));
  const isFormVisible = formOpen ?? vehicles.length === 0;

  const activeVehicleId = useMemo(() => {
    if (riderMe?.activeVehicleId) return riderMe.activeVehicleId;
    return vehicles.find((v) => v.active)?.vehicleId ?? '';
  }, [riderMe?.activeVehicleId, vehicles]);

  const docSummaryMap = useMemo(() => {
    const map = new Map<string, VehicleDocSummary>();
    for (const v of vehicles) {
      const rc = docStateFor(riderDocs, 'rc', v.vehicleId, vehicles.length);
      const insurance = docStateFor(riderDocs, 'insurance', v.vehicleId, vehicles.length);
      const puc = docStateFor(riderDocs, 'puc', v.vehicleId, vehicles.length);
      const allApproved = rc === 'approved' && insurance === 'approved' && puc === 'approved';
      const needsAction = rc === 'missing' || insurance === 'missing' || puc === 'missing';
      map.set(v.vehicleId, { rc, insurance, puc, allApproved, needsAction });
    }
    return map;
  }, [riderDocs, vehicles]);

  const filteredVehicles = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return vehicles.filter((v) => {
      const isDelivery = DELIVERY_CLASSES.has(v.vehicleClass);
      if (listFilter === 'passenger' && isDelivery) return false;
      if (listFilter === 'delivery' && !isDelivery) return false;
      if (q) {
        const hay = [
          v.registrationNumber,
          formatPlateDisplay(v.registrationNumber),
          CLASS_LABELS[v.vehicleClass] ?? v.vehicleClass,
          v.make,
          v.model,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [vehicles, listFilter, searchText]);

  const cleanReg = regNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const regHint =
    cleanReg.length > 0 && cleanReg.length < 6 ? 'Enter at least 6 characters (e.g. TS09AB1234)' : '';
  const canAdd = cleanReg.length >= 6 && cleanReg.length <= 20 && !busy;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2400);
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['rider-vehicles'] }),
        qc.invalidateQueries({ queryKey: ['rider-documents'] }),
        qc.invalidateQueries({ queryKey: ['rider-me'] }),
        qc.invalidateQueries({ queryKey: ['captain-me'] }),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [qc]);

  const onSelectClass = useCallback((opt: ClassOption) => {
    void Haptics.selectionAsync().catch(() => {});
    setSelectedClass(opt);
    if (opt.mode === 'passenger') {
      setSeats(String(opt.defaultSeats ?? 4));
      setIsAC(Boolean(opt.defaultAc));
    } else {
      setCapacityKg(String(opt.defaultKg ?? 25));
      setCapacityCbm(String(opt.defaultCbm ?? 0.25));
    }
  }, []);

  const handleAddVehicle = async () => {
    if (!canAdd) return;
    setBusy(true);
    setError('');
    try {
      const body =
        selectedClass.mode === 'passenger'
          ? {
              vehicleClass: selectedClass.id,
              registrationNumber: cleanReg,
              seats: Math.max(1, Number.parseInt(seats, 10) || selectedClass.defaultSeats || 1),
              isAC,
              ...(make.trim() ? { make: make.trim() } : {}),
              ...(model.trim() ? { model: model.trim() } : {}),
            }
          : {
              vehicleClass: selectedClass.id,
              registrationNumber: cleanReg,
              capacityKg: Math.max(1, Number.parseFloat(capacityKg) || 20),
              capacityCbm: Math.max(0.05, Number.parseFloat(capacityCbm) || 0.2),
              ...(make.trim() ? { make: make.trim() } : {}),
              ...(model.trim() ? { model: model.trim() } : {}),
            };

      const created = await api<VehicleRow>('/rider/vehicles', { method: 'POST', body });
      let activateWarning = '';
      if (created?.vehicleId) {
        try {
          await api(`/rider/vehicles/${created.vehicleId}`, {
            method: 'PATCH',
            body: { active: true },
          });
        } catch (actErr) {
          activateWarning =
            actErr instanceof Error ? actErr.message : 'Saved, but could not activate yet.';
        }
      }
      setRegNumber('');
      setMake('');
      setModel('');
      setFormOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['rider-vehicles'] }),
        qc.invalidateQueries({ queryKey: ['rider-me'] }),
        qc.invalidateQueries({ queryKey: ['captain-me'] }),
      ]);
      if (activateWarning) {
        setError(activateWarning);
      } else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        showToast('Vehicle saved & set active');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register vehicle');
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = useCallback(
    async (vehicleId: string) => {
      setActivatingId(vehicleId);
      setError('');
      try {
        await api(`/rider/vehicles/${vehicleId}`, {
          method: 'PATCH',
          body: { active: true },
        });
        qc.setQueryData<VehicleRow[]>(['rider-vehicles'], (prev) =>
          Array.isArray(prev)
            ? prev.map((row) => ({ ...row, active: row.vehicleId === vehicleId }))
            : prev,
        );
        qc.setQueryData<{ activeVehicleId?: string }>(['rider-me'], (prev) => ({
          ...(prev ?? {}),
          activeVehicleId: vehicleId,
        }));
        await Promise.all([
          qc.invalidateQueries({ queryKey: ['rider-vehicles'] }),
          qc.invalidateQueries({ queryKey: ['rider-me'] }),
          qc.invalidateQueries({ queryKey: ['captain-me'] }),
        ]);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        showToast('Active vehicle switched');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not activate vehicle');
      } finally {
        setActivatingId(null);
      }
    },
    [qc, showToast],
  );

  const handleUploadDocs = useCallback((vehicleId: string) => {
    router.push({ pathname: '/documents', params: { vehicleId } });
  }, []);

  const activeVehicle = useMemo(
    () => vehicles.find((v) => v.vehicleId === activeVehicleId) ?? vehicles[0] ?? null,
    [vehicles, activeVehicleId],
  );
  const activeDocs = activeVehicle ? docSummaryMap.get(activeVehicle.vehicleId) : undefined;
  const activeApprovedCount = activeDocs
    ? (activeDocs.rc === 'approved' ? 1 : 0) +
      (activeDocs.insurance === 'approved' ? 1 : 0) +
      (activeDocs.puc === 'approved' ? 1 : 0)
    : 0;

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      {showOnboarding ? (
        <OnboardingStepper
          currentStep={2}
          title="Your Vehicle"
          subtitle="Add & activate a ride or parcel vehicle"
        />
      ) : (
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={6}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ArrowLeft color={p.onSurface} size={18} strokeWidth={2.3} />
          </Pressable>
          <View style={styles.topCopy}>
            <Text style={styles.topTitle}>My Vehicles</Text>
            <Text style={styles.topSub}>
              {vehicles.length} registered
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => setFormOpen((prev) => !(prev ?? vehicles.length === 0))}
            style={({ pressed }) => [
              styles.addHeaderBtn,
              isFormVisible && styles.addHeaderBtnActive,
              pressed && styles.pressed,
            ]}
          >
            {isFormVisible ? (
              <X color={p.primary} size={14} strokeWidth={2.5} />
            ) : (
              <Plus color="#FFFFFF" size={14} strokeWidth={2.5} />
            )}
            <Text style={[styles.addHeaderText, isFormVisible && styles.addHeaderTextActive]}>
              {isFormVisible ? 'Close' : 'Add'}
            </Text>
          </Pressable>
        </View>
      )}

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={p.primary}
              colors={[p.primary]}
            />
          }
        >
          {toast ? (
            <Animated.View entering={FadeIn.duration(140)} style={styles.toastBox}>
              <CheckCircle2 color={p.primary} size={14} strokeWidth={2.5} />
              <Text style={styles.toastText}>{toast}</Text>
            </Animated.View>
          ) : null}

          {error ? (
            <View style={styles.errorBox} accessibilityRole="alert">
              <Text style={styles.errorText}>{error}</Text>
              <Pressable hitSlop={8} onPress={() => setError('')}>
                <X color="#B91C1C" size={14} strokeWidth={2.4} />
              </Pressable>
            </View>
          ) : null}

          {/* Sleek Dark Emerald Active Vehicle Hero Card (with 3D Asset) */}
          {!showOnboarding && activeVehicle && !vehiclesQuery.isLoading ? (
            <Animated.View entering={FadeIn.duration(160)} style={styles.heroCard}>
              <View style={styles.heroArtWrap}>
                {activeVehicle.vehicleClass in ASSETS_3D.vehicles ? (
                  <Image
                    source={getVehicle3DAsset(activeVehicle.vehicleClass as Vehicle3DKey)}
                    style={styles.heroArt}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                ) : TWO_WHEELER_CLASSES.has(activeVehicle.vehicleClass) ? (
                  <Bike color="#A7F3D0" size={24} strokeWidth={2.2} />
                ) : (
                  <Car color="#A7F3D0" size={24} strokeWidth={2.2} />
                )}
              </View>
              <View style={styles.heroCopy}>
                <View style={styles.heroBadgeRow}>
                  <View style={styles.heroDot} />
                  <Text style={styles.heroEyebrow}>ACTIVE VEHICLE</Text>
                </View>
                <Text style={styles.heroTitle} numberOfLines={1}>
                  {formatPlateDisplay(activeVehicle.registrationNumber)}
                </Text>
                <Text style={styles.heroSub} numberOfLines={1}>
                  {CLASS_LABELS[activeVehicle.vehicleClass] ??
                    activeVehicle.vehicleClass.replace(/_/g, ' ')}
                  {activeVehicle.make || activeVehicle.model
                    ? ` · ${[activeVehicle.make, activeVehicle.model].filter(Boolean).join(' ')}`
                    : ''}
                </Text>
              </View>
              <View style={styles.heroScore}>
                <Text style={styles.heroScoreNum}>{activeApprovedCount}/3</Text>
                <Text style={styles.heroScoreLabel}>docs</Text>
              </View>
            </Animated.View>
          ) : null}

          {/* Search & Mode Filter (only when multiple vehicles) */}
          {vehicles.length > 1 ? (
            <View style={styles.filterWrap}>
              <View style={styles.searchBox}>
                <Search color={p.onSurfaceVariant} size={14} strokeWidth={2.2} />
                <TextInput
                  value={searchText}
                  onChangeText={setSearchText}
                  placeholder="Search plate, class or model..."
                  placeholderTextColor="#7A8982"
                  style={styles.searchInput}
                />
                {searchText ? (
                  <Pressable hitSlop={8} onPress={() => setSearchText('')}>
                    <X color={p.onSurfaceVariant} size={14} strokeWidth={2.4} />
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.segment} accessibilityRole="tablist">
                {LIST_FILTERS.map((f) => {
                  const active = listFilter === f.id;
                  return (
                    <Pressable
                      key={f.id}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => {});
                        setListFilter(f.id);
                      }}
                      style={[styles.segItem, active && styles.segItemActive]}
                    >
                      <Text style={[styles.segText, active && styles.segTextActive]}>{f.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {/* Registered Vehicles List */}
          {vehiclesQuery.isLoading ? (
            <View style={styles.skeletonList}>
              {[0, 1].map((idx) => (
                <View key={idx} style={styles.skeletonCard}>
                  <SkeletonBlock width={40} height={40} borderRadius={10} />
                  <View style={styles.skelBody}>
                    <SkeletonBlock width="50%" height={14} borderRadius={5} />
                    <SkeletonBlock width="38%" height={11} borderRadius={4} />
                  </View>
                  <SkeletonBlock width={68} height={28} borderRadius={8} />
                </View>
              ))}
            </View>
          ) : vehiclesQuery.isError ? (
            <View style={styles.errorState}>
              <AlertCircle color="#B91C1C" size={24} strokeWidth={2.2} />
              <Text style={styles.errorTitle}>Could not load vehicles</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => void vehiclesQuery.refetch()}
                style={styles.retryBtn}
              >
                <RefreshCw color="#FFFFFF" size={14} strokeWidth={2.4} />
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : filteredVehicles.length > 0 ? (
            <View style={styles.listSection}>
              {filteredVehicles.map((v) => (
                <VehicleCard
                  key={v.vehicleId}
                  vehicle={v}
                  isActive={v.vehicleId === activeVehicleId}
                  docs={
                    docSummaryMap.get(v.vehicleId) ?? {
                      rc: 'missing',
                      insurance: 'missing',
                      puc: 'missing',
                      allApproved: false,
                      needsAction: true,
                    }
                  }
                  activating={activatingId === v.vehicleId}
                  docsError={docsQuery.isError}
                  onActivate={(id) => void handleActivate(id)}
                  onUploadDocs={handleUploadDocs}
                />
              ))}
            </View>
          ) : vehicles.length > 0 ? (
            <Text style={styles.emptyFilter}>No vehicles match your filter.</Text>
          ) : null}

          {/* Collapsible Register New Vehicle Card */}
          {isFormVisible ? (
            <Animated.View entering={FadeIn.duration(160)} style={styles.card}>
              <View style={styles.cardHeader}>
                <Plus color={p.primary} size={16} strokeWidth={2.6} />
                <Text style={styles.cardTitle}>Register New Vehicle</Text>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsScroll}
              >
                {VEHICLE_CLASSES.map((opt) => {
                  const active = selectedClass.id === opt.id;
                  const has3D = opt.id in ASSETS_3D.vehicles;
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => onSelectClass(opt)}
                      style={[styles.classCard, active && styles.classCardActive]}
                    >
                      <View style={styles.classArtWrap}>
                        {has3D ? (
                          <Image
                            source={getVehicle3DAsset(opt.id as Vehicle3DKey)}
                            style={styles.classArt}
                            contentFit="cover"
                            cachePolicy="memory-disk"
                          />
                        ) : opt.mode === 'delivery' ? (
                          <Package color={active ? p.primary : p.onSurfaceVariant} size={18} />
                        ) : TWO_WHEELER_CLASSES.has(opt.id) ? (
                          <Bike color={active ? p.primary : p.onSurfaceVariant} size={18} />
                        ) : (
                          <Car color={active ? p.primary : p.onSurfaceVariant} size={18} />
                        )}
                      </View>
                      <Text
                        style={[styles.classCardText, active && styles.classCardTextActive]}
                        numberOfLines={1}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Registration Plate *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="TS09AB1234"
                  placeholderTextColor={p.outline}
                  autoCapitalize="characters"
                  maxLength={20}
                  value={cleanReg}
                  onChangeText={setRegNumber}
                />
                {regHint ? <Text style={styles.hintText}>{regHint}</Text> : null}
              </View>

              <View style={styles.twoCol}>
                <View style={[styles.fieldGroup, styles.flex]}>
                  <Text style={styles.label}>Make</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Maruti"
                    placeholderTextColor={p.outline}
                    value={make}
                    onChangeText={setMake}
                  />
                </View>
                <View style={[styles.fieldGroup, styles.flex]}>
                  <Text style={styles.label}>Model</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Dzire"
                    placeholderTextColor={p.outline}
                    value={model}
                    onChangeText={setModel}
                  />
                </View>
              </View>

              {selectedClass.mode === 'passenger' ? (
                <View style={styles.twoCol}>
                  <View style={[styles.fieldGroup, styles.flex]}>
                    <Text style={styles.label}>Seats</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="number-pad"
                      maxLength={2}
                      value={seats}
                      onChangeText={setSeats}
                    />
                  </View>
                  <View style={[styles.fieldGroup, styles.flex]}>
                    <Text style={styles.label}>AC Working</Text>
                    <View style={styles.acBox}>
                      <Snowflake color={isAC ? p.primary : p.onSurfaceVariant} size={15} />
                      <Switch
                        value={isAC}
                        onValueChange={setIsAC}
                        trackColor={{ false: '#CBD5E1', true: p.primary }}
                        thumbColor="#FFFFFF"
                      />
                    </View>
                  </View>
                </View>
              ) : (
                <View style={styles.twoCol}>
                  <View style={[styles.fieldGroup, styles.flex]}>
                    <Text style={styles.label}>Max Payload (kg)</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="decimal-pad"
                      value={capacityKg}
                      onChangeText={setCapacityKg}
                    />
                  </View>
                  <View style={[styles.fieldGroup, styles.flex]}>
                    <Text style={styles.label}>Volume (CBM)</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="decimal-pad"
                      value={capacityCbm}
                      onChangeText={setCapacityCbm}
                    />
                  </View>
                </View>
              )}

              <Pressable
                accessibilityRole="button"
                disabled={!canAdd}
                onPress={() => void handleAddVehicle()}
                style={[styles.primaryBtn, !canAdd && styles.btnDisabled]}
              >
                {busy ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <>
                    <Plus color="#FFFFFF" size={16} strokeWidth={2.5} />
                    <Text style={styles.primaryBtnText}>Save & Activate Vehicle</Text>
                  </>
                )}
              </Pressable>
            </Animated.View>
          ) : null}

          {showOnboarding ? (
            <Pressable
              accessibilityRole="button"
              disabled={vehicles.length === 0}
              onPress={() => router.push('/documents')}
              style={[styles.primaryBtn, vehicles.length === 0 && styles.btnDisabled]}
            >
              <Text style={styles.primaryBtnText}>
                {vehicles.length === 0
                  ? 'Register a vehicle to continue'
                  : 'Continue to Documents'}
              </Text>
              <ArrowRight color="#FFFFFF" size={16} strokeWidth={2.4} />
            </Pressable>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  flex: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 4,
    paddingBottom: 8,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 16 },
  topSub: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11 },
  addHeaderBtn: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 9,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  addHeaderBtnActive: {
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
  },
  addHeaderText: { fontFamily: fonts.bold, fontSize: 12, color: '#FFFFFF' },
  addHeaderTextActive: { color: p.primary },
  scroll: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 10,
    paddingBottom: 24,
    gap: 10,
  },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#04281D',
    borderRadius: 16,
    padding: 13,
  },
  heroArtWrap: {
    width: 56,
    height: 48,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(167,243,208,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroArt: { width: '100%', height: '100%' },
  heroCopy: { flex: 1, gap: 2 },
  heroBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#34D399' },
  heroEyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    color: '#A7F3D0',
    letterSpacing: 0.7,
  },
  heroTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 16.5,
    color: '#FFFFFF',
    letterSpacing: 0.4,
    fontVariant: ['tabular-nums'],
  },
  heroSub: { fontFamily: fonts.medium, fontSize: 11.5, color: 'rgba(255,255,255,0.74)' },
  heroScore: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 2,
    borderColor: 'rgba(52,211,153,0.55)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroScoreNum: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  heroScoreLabel: { fontFamily: fonts.semibold, fontSize: 9, color: '#A7F3D0' },
  toastBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  toastText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  errorText: { flex: 1, color: '#B91C1C', fontFamily: fonts.semibold, fontSize: 12 },
  filterWrap: { gap: 6 },
  searchBox: {
    height: 36,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    gap: 7,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurface,
    paddingVertical: 0,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: '#EDF2EE',
    borderRadius: 9,
    padding: 2,
    gap: 2,
  },
  segItem: {
    flex: 1,
    height: 28,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segItemActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E9E4',
  },
  segText: { fontFamily: fonts.semibold, fontSize: 11.5, color: p.onSurfaceVariant },
  segTextActive: { fontFamily: fonts.bold, color: p.primary },
  skeletonList: { gap: 8 },
  skeletonCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 11,
  },
  skelBody: { flex: 1, gap: 5 },
  errorState: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  errorTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface },
  retryBtn: {
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 9,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  retryText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#FFFFFF' },
  listSection: { gap: 8 },
  emptyFilter: {
    textAlign: 'center',
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurfaceVariant,
    paddingVertical: 14,
  },
  vehicleRow: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 11,
    gap: 8,
  },
  vehicleRowActive: {
    borderColor: p.primary,
    backgroundColor: '#F6FBF8',
  },
  vehicleTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  vehicleIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E6ECE8',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  vehicleArt: { width: '100%', height: '100%' },
  vehicleMeta: { flex: 1, gap: 1 },
  vehicleReg: {
    color: p.onSurface,
    fontFamily: fonts.extrabold,
    fontSize: 14,
    letterSpacing: 0.4,
    fontVariant: ['tabular-nums'],
  },
  vehicleSub: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11.5 },
  activePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    paddingHorizontal: 9,
    height: 28,
    borderRadius: 8,
  },
  activePillText: { color: p.primary, fontFamily: fonts.bold, fontSize: 11 },
  activateBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: p.primary,
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activateBtnText: { color: p.primary, fontFamily: fonts.bold, fontSize: 11.5 },
  docBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: '#EDF2EE',
  },
  docChips: { flexDirection: 'row', gap: 5 },
  docChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    height: 20,
    borderRadius: 5,
  },
  docChipOk: { backgroundColor: '#EBF5F0' },
  docChipPending: { backgroundColor: '#FFFBEB' },
  docChipMissing: { backgroundColor: '#FEF2F2' },
  docChipText: { fontFamily: fonts.extrabold, fontSize: 9.5, letterSpacing: 0.3 },
  docChipTextOk: { color: p.primary },
  docChipTextPending: { color: '#B45309' },
  docChipTextMissing: { color: '#B91C1C' },
  docErrText: { fontFamily: fonts.medium, fontSize: 11, color: '#B91C1C' },
  uploadLink: { fontFamily: fonts.bold, fontSize: 11, color: '#B45309' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    gap: 10,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 14 },
  label: { color: p.onSurface, fontFamily: fonts.bold, fontSize: 11.5 },
  hintText: { color: '#B45309', fontFamily: fonts.medium, fontSize: 11 },
  chipsScroll: { gap: 7, paddingVertical: 2 },
  classCard: {
    width: 78,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: '#F6F9F7',
    borderWidth: 1,
    borderColor: '#E2E9E4',
  },
  classCardActive: {
    backgroundColor: '#EBF5F0',
    borderColor: p.primary,
  },
  classArtWrap: {
    width: 44,
    height: 36,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  classArt: { width: '100%', height: '100%' },
  classCardText: { color: p.onSurfaceVariant, fontFamily: fonts.bold, fontSize: 10.5 },
  classCardTextActive: { color: p.primary },
  fieldGroup: { gap: 4 },
  twoCol: { flexDirection: 'row', gap: 8 },
  input: {
    height: 42,
    backgroundColor: '#F6F9F7',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    borderRadius: 9,
    paddingHorizontal: 11,
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: p.onSurface,
  },
  acBox: {
    height: 42,
    backgroundColor: '#F6F9F7',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    borderRadius: 9,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  primaryBtn: {
    backgroundColor: p.primary,
    borderRadius: 10,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  btnDisabled: { opacity: 0.45 },
  primaryBtnText: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 13.5 },
  pressed: { opacity: 0.82, transform: [{ scale: 0.98 }] },
});
