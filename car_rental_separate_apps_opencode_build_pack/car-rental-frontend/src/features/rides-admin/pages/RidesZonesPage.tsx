import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Globe,
  Layers,
  MapPin,
  PauseCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ApiError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import {
  newRidesConfigIdempotencyKey,
  ridesConfigApi,
  validateRideZoneCreatePayload,
  type RideZoneBulkPincodesResult,
  type RideZoneTenantSummary,
  type RideZoneUpsertPayload,
  type RideZoneView,
} from '../api/rides-config.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Modal } from '@/shared/components/ui/Modal';
import { Switch } from '@/shared/components/ui/Switch';
import { Textarea } from '@/shared/components/ui/Textarea';
import { PincodeDirectoryPanel } from '../components/PincodeDirectoryPanel';
import { RequestedPinsPanel } from '../components/RequestedPinsPanel';

const VEHICLE_CLASSES = [
  { key: 'BIKE', label: 'Bike' },
  { key: 'AUTO', label: 'Auto' },
  { key: 'CAB_MINI', label: 'Mini' },
  { key: 'CAB_PRIME', label: 'Prime' },
  { key: 'CAB_SUV', label: 'SUV' },
] as const;

const PAYMENT_METHODS = [
  { key: 'online', label: 'Online' },
  { key: 'company_qr', label: 'Company QR' },
  { key: 'cash', label: 'Cash' },
] as const;

const TIERS = [
  { key: 'tier_1', label: 'Tier 1' },
  { key: 'tier_2', label: 'Tier 2' },
  { key: 'tier_3', label: 'Tier 3' },
] as const;

type StatusFilter = 'all' | 'active' | 'inactive';
type PinModalTab = 'single' | 'bulk';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function parseList(text: string): string[] {
  return [
    ...new Set(
      String(text ?? '')
        .split(/[\s,;]+/)
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

function classLabel(key: string): string {
  return VEHICLE_CLASSES.find((v) => v.key === key)?.label ?? key;
}

function paymentLabel(key: string): string {
  return PAYMENT_METHODS.find((m) => m.key === key)?.label ?? key;
}

interface ZoneFormState {
  name: string;
  city: string;
  tier: string;
  pincodesText: string;
  maxRoadKm: string;
  enabledVehicleClasses: string[];
  paymentMethods: string[];
  fallbackDistanceAllowed: boolean;
  active: boolean;
  notifyUsers: boolean;
  forceNotify: boolean;
  notifyPause: boolean;
  launchConfigText: string;
}

const EMPTY_FORM: ZoneFormState = {
  name: '',
  city: '',
  tier: 'tier_1',
  pincodesText: '',
  maxRoadKm: '',
  enabledVehicleClasses: ['BIKE', 'AUTO'],
  paymentMethods: ['online', 'company_qr'],
  fallbackDistanceAllowed: false,
  active: true,
  notifyUsers: true,
  forceNotify: false,
  notifyPause: true,
  launchConfigText: '',
};

function zoneToForm(zone: RideZoneView): ZoneFormState {
  return {
    name: zone.name ?? '',
    city: zone.city ?? '',
    tier: zone.tier ?? 'tier_1',
    pincodesText: (zone.pincodes ?? []).join(', '),
    maxRoadKm: zone.maxRoadKm !== undefined ? String(zone.maxRoadKm) : '',
    enabledVehicleClasses: Array.isArray(zone.enabledVehicleClasses)
      ? [...zone.enabledVehicleClasses]
      : [],
    paymentMethods: Array.isArray(zone.paymentMethods) ? [...zone.paymentMethods] : [],
    fallbackDistanceAllowed: zone.fallbackDistanceAllowed === true,
    active: zone.active === true,
    notifyUsers: true,
    forceNotify: false,
    notifyPause: true,
    launchConfigText: zone.launchConfig ? JSON.stringify(zone.launchConfig, null, 2) : '',
  };
}

/**
 * SuperAdmin / Admin Ride Zones & Serviceable Pincodes CRUD console.
 * Uses a clean CRUD table with one-click Active/Inactive switch, modal Create/Edit,
 * and dedicated Manage Pincodes modal (single-PIN chips + bulk dry-run).
 * Zero native form controls (no native select, checkbox, or radio).
 */
export function RidesZonesPage() {
  const isSuperAdminView =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/superadmin');
  const [tenants, setTenants] = useState<RideZoneTenantSummary[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(
    isSuperAdminView ? 'comp_demo_seed01' : '',
  );
  const [zones, setZones] = useState<RideZoneView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Page-level view switcher & table filters
  const [pageTab, setPageTab] = useState<'zones' | 'directory' | 'requested'>('zones');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pinCheckInput, setPinCheckInput] = useState('');

  // Create / Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [form, setForm] = useState<ZoneFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [showAdvancedJson, setShowAdvancedJson] = useState(false);

  // Manage Pincodes Modal (single + bulk)
  const [pinZoneId, setPinZoneId] = useState<string | null>(null);
  const [pinModalTab, setPinModalTab] = useState<PinModalTab>('single');
  const [singlePinInput, setSinglePinInput] = useState('');
  const [singlePinFilter, setSinglePinFilter] = useState('');
  const [singlePinBusy, setSinglePinBusy] = useState<string | null>(null);
  const [bulkText, setBulkText] = useState('');
  const [bulkMode, setBulkMode] = useState<'add' | 'remove'>('add');
  const [bulkSkipConflicts, setBulkSkipConflicts] = useState(true);
  const [bulkPreview, setBulkPreview] = useState<RideZoneBulkPincodesResult | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [cityLookupQuery, setCityLookupQuery] = useState('');
  const [cityLookupBusy, setCityLookupBusy] = useState(false);
  const [cityLookupInfo, setCityLookupInfo] = useState<string | null>(null);
  const [pinModalError, setPinModalError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await ridesConfigApi.listZones(
        isSuperAdminView && selectedCompanyId ? { companyId: selectedCompanyId } : {},
      );
      setZones(Array.isArray(next) ? next : []);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [isSuperAdminView, selectedCompanyId]);

  useEffect(() => {
    if (!isSuperAdminView) return;
    let active = true;
    void ridesConfigApi
      .listZoneTenants()
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res?.tenants) ? res.tenants : [];
        setTenants(list);
        if (list.length > 0 && !list.some((t) => t.companyId === selectedCompanyId)) {
          const preferred = list.find((t) => t.companyId === 'comp_demo_seed01') ?? list[0];
          setSelectedCompanyId(preferred.companyId);
        }
      })
      .catch(() => {
        // Fallback keeps default comp_demo_seed01 selectable.
      });
    return () => {
      active = false;
    };
  }, [isSuperAdminView]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchForm = (patch: Partial<ZoneFormState>) =>
    setForm((current) => ({ ...current, ...patch }));

  const openCreateModal = () => {
    setEditingZoneId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (zone: RideZoneView) => {
    setEditingZoneId(zone.zoneId);
    setForm(zoneToForm(zone));
    setFormError(null);
    setFormOpen(true);
  };

  const openDuplicateModal = (zone: RideZoneView) => {
    setEditingZoneId(null);
    setForm({
      ...zoneToForm(zone),
      name: `${zone.name} Copy`,
      pincodesText: '',
      active: false,
    });
    setFormError(null);
    setNotice(`Cloned settings from "${zone.name}". Add pincodes and save to create.`);
    setFormOpen(true);
  };

  const closeFormModal = () => {
    if (submitting) return;
    setFormOpen(false);
    setEditingZoneId(null);
    setFormError(null);
  };

  const openPinsModal = (zone: RideZoneView, initialTab: PinModalTab = 'single') => {
    setPinZoneId(zone.zoneId);
    setPinModalTab(initialTab);
    setSinglePinInput('');
    setSinglePinFilter('');
    setBulkText('');
    setBulkMode('add');
    setBulkSkipConflicts(true);
    setBulkPreview(null);
    setPinModalError(null);
  };

  const closePinsModal = () => {
    if (bulkBusy || singlePinBusy) return;
    setPinZoneId(null);
    setPinModalError(null);
  };

  const activePinZone = useMemo(
    () => (pinZoneId ? zones.find((z) => z.zoneId === pinZoneId) ?? null : null),
    [pinZoneId, zones],
  );

  // Derived KPI & filters
  const activeCount = useMemo(() => zones.filter((z) => z.active).length, [zones]);
  const inactiveCount = zones.length - activeCount;
  const totalActivePins = useMemo(
    () => new Set(zones.flatMap((z) => (z.active ? (z.pincodes ?? []) : []))).size,
    [zones],
  );
  const citiesCovered = useMemo(
    () =>
      new Set(
        zones
          .filter((z) => z.active && z.city)
          .map((z) => z.city.trim().toLowerCase()),
      ).size,
    [zones],
  );

  const filteredZones = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return zones.filter((zone) => {
      if (statusFilter === 'active' && !zone.active) return false;
      if (statusFilter === 'inactive' && zone.active) return false;
      if (!q) return true;
      return (
        zone.name.toLowerCase().includes(q) ||
        zone.city.toLowerCase().includes(q) ||
        zone.zoneId.toLowerCase().includes(q) ||
        (zone.pincodes ?? []).some((pin) => pin.includes(q))
      );
    });
  }, [zones, statusFilter, searchQuery]);

  const cleanCheckPin = pinCheckInput.trim();
  const matchedCheckZone = useMemo(() => {
    if (!/^[1-9][0-9]{5}$/.test(cleanCheckPin)) return null;
    return zones.find((z) => z.active && (z.pincodes ?? []).includes(cleanCheckPin)) ?? null;
  }, [cleanCheckPin, zones]);

  const onToggleActive = async (zone: RideZoneView) => {
    if (togglingId) return;
    const nextActive = !zone.active;
    setTogglingId(zone.zoneId);
    setError(null);
    setNotice(null);
    // Optimistic update for snappy feel
    setZones((curr) =>
      curr.map((z) => (z.zoneId === zone.zoneId ? { ...z, active: nextActive } : z)),
    );
    const scopeCompany = isSuperAdminView && selectedCompanyId ? selectedCompanyId : undefined;
    try {
      await ridesConfigApi.updateZone(
        zone.zoneId,
        { active: nextActive },
        newRidesConfigIdempotencyKey('rides-zone-toggle'),
        scopeCompany,
      );
      setNotice(
        `"${zone.name}" is now ${nextActive ? 'active — rides enabled for its pincodes' : 'inactive — paused for new bookings'}.`,
      );
      await load();
    } catch (err) {
      // Revert optimistic toggle on error
      setZones((curr) =>
        curr.map((z) => (z.zoneId === zone.zoneId ? { ...z, active: zone.active } : z)),
      );
      setError(errorText(err));
    } finally {
      setTogglingId(null);
    }
  };

  const toggleClass = (klass: string) => {
    setForm((current) => ({
      ...current,
      enabledVehicleClasses: current.enabledVehicleClasses.includes(klass)
        ? current.enabledVehicleClasses.filter((entry) => entry !== klass)
        : [...current.enabledVehicleClasses, klass],
    }));
  };

  const togglePayment = (method: string) => {
    setForm((current) => ({
      ...current,
      paymentMethods: current.paymentMethods.includes(method)
        ? current.paymentMethods.filter((entry) => entry !== method)
        : [...current.paymentMethods, method],
    }));
  };

  const onSubmitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setFormError(null);

    let launchConfig: Record<string, any> | undefined;
    const launchText = form.launchConfigText.trim();
    if (launchText) {
      try {
        const parsed = JSON.parse(launchText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setFormError('Launch config must be a JSON object.');
          return;
        }
        launchConfig = parsed;
      } catch {
        setFormError('Launch config must be valid JSON.');
        return;
      }
    }

    const maxRoadKm = form.maxRoadKm.trim() ? Number(form.maxRoadKm.trim()) : undefined;
    if (maxRoadKm !== undefined && (!Number.isFinite(maxRoadKm) || maxRoadKm < 1)) {
      setFormError('Max road km must be a number ≥ 1.');
      return;
    }

    const payload: RideZoneUpsertPayload = {
      name: form.name.trim(),
      city: form.city.trim(),
      tier: form.tier,
      pincodes: parseList(form.pincodesText),
      enabledVehicleClasses: form.enabledVehicleClasses,
      paymentMethods: form.paymentMethods,
      ...(maxRoadKm !== undefined ? { maxRoadKm } : {}),
      fallbackDistanceAllowed: form.fallbackDistanceAllowed,
      active: form.active,
      ...(editingZoneId
        ? {
            notifyUsers: form.notifyUsers,
            forceNotify: form.forceNotify,
            notifyPause: form.notifyPause,
          }
        : {}),
      ...(launchConfig ? { launchConfig } : {}),
    };

    const validation = validateRideZoneCreatePayload(payload);
    if (!validation.ok) {
      setFormError(validation.error ?? 'Please check the zone fields.');
      return;
    }

    setSubmitting(true);
    const scopeCompany = isSuperAdminView && selectedCompanyId ? selectedCompanyId : undefined;
    try {
      const saved = editingZoneId
        ? await ridesConfigApi.updateZone(
            editingZoneId,
            payload,
            newRidesConfigIdempotencyKey('rides-zone-update'),
            scopeCompany,
          )
        : await ridesConfigApi.createZone(
            payload,
            newRidesConfigIdempotencyKey('rides-zone-create'),
            scopeCompany,
          );
      setNotice(
        editingZoneId
          ? `Updated zone "${saved.name}" (${saved.zoneId}).`
          : `Created zone "${saved.name}" (${saved.zoneId}).`,
      );
      setFormOpen(false);
      setEditingZoneId(null);
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const runSinglePin = async (zone: RideZoneView, pincode: string, mode: 'add' | 'remove') => {
    const clean = pincode.trim();
    if (!/^[1-9][0-9]{5}$/.test(clean)) {
      setPinModalError('Enter a valid 6-digit Indian pincode (e.g. 500081).');
      return;
    }
    setSinglePinBusy(`${mode}:${clean}`);
    setPinModalError(null);
    const scopeCompany = isSuperAdminView && selectedCompanyId ? selectedCompanyId : undefined;
    try {
      const res = await ridesConfigApi.bulkUpdateZonePincodes(
        zone.zoneId,
        { pincodes: [clean], mode, dryRun: false, onConflict: 'block' },
        newRidesConfigIdempotencyKey(`rides-pin-${mode}`),
        scopeCompany,
      );
      if (mode === 'add' && res.conflicts.length > 0) {
        setPinModalError(`PIN ${clean} is already active in "${res.conflicts[0].zoneName}".`);
      } else {
        setSinglePinInput('');
        setNotice(
          mode === 'add'
            ? `Added PIN ${clean} to "${zone.name}" (total ${res.totalPincodes}).`
            : `Removed PIN ${clean} from "${zone.name}" (total ${res.totalPincodes}).`,
        );
      }
      await load();
    } catch (err) {
      setPinModalError(errorText(err));
    } finally {
      setSinglePinBusy(null);
    }
  };

  const runCityLookup = async () => {
    const q = cityLookupQuery.trim();
    if (q.length < 2) {
      setPinModalError('Enter a city, district, state, or PIN prefix (min 2 chars).');
      return;
    }
    setCityLookupBusy(true);
    setPinModalError(null);
    setCityLookupInfo(null);
    try {
      const res = await ridesConfigApi.lookupPincodes(q);
      if (res.pincodes.length === 0) {
        setCityLookupInfo(`No PINs found for "${q}".`);
        return;
      }
      const existing = parseList(bulkText);
      const merged = [...new Set([...existing, ...res.pincodes.map((p) => p.pincode)])];
      setBulkText(merged.join(', '));
      setBulkPreview(null);
      setCityLookupInfo(
        `Loaded ${res.pincodes.length} PINs for "${q}" (source: ${res.source}). Review with Preview before applying.`,
      );
    } catch (err) {
      setPinModalError(errorText(err));
    } finally {
      setCityLookupBusy(false);
    }
  };

  const runBulkPins = async (dryRun: boolean) => {
    if (!activePinZone) return;
    const pincodes = parseList(bulkText);
    if (pincodes.length === 0) {
      setPinModalError('Paste at least one 6-digit pincode.');
      return;
    }
    setBulkBusy(true);
    setPinModalError(null);
    const scopeCompany = isSuperAdminView && selectedCompanyId ? selectedCompanyId : undefined;
    try {
      const res = await ridesConfigApi.bulkUpdateZonePincodes(
        activePinZone.zoneId,
        {
          pincodes,
          mode: bulkMode,
          dryRun,
          onConflict: bulkSkipConflicts ? 'skip' : 'block',
        },
        newRidesConfigIdempotencyKey('rides-bulk-pins'),
        scopeCompany,
      );
      setBulkPreview(res);
      if (!dryRun) {
        setNotice(
          `${res.zoneName}: ${
            res.mode === 'add' ? `+${res.added.length} added` : `−${res.removed.length} removed`
          } (total ${res.totalPincodes} PINs).`,
        );
        await load();
      }
    } catch (err) {
      setPinModalError(errorText(err));
    } finally {
      setBulkBusy(false);
    }
  };

  const filteredModalPins = useMemo(() => {
    const pins = activePinZone?.pincodes ?? [];
    const q = singlePinFilter.trim();
    if (!q) return pins;
    return pins.filter((pin) => pin.includes(q));
  }, [activePinZone?.pincodes, singlePinFilter]);

  return (
    <div data-testid="rides-zones-page" className="space-y-4">
      <PageHeader
        title="Ride Zones & Pincodes"
        description="Control where rides are live. Toggle zones on/off in one click, add or remove individual pincodes, and manage vehicle & payment rules in clean modals."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              loading={refreshing}
              onClick={() => void load()}
              data-testid="rides-zones-refresh"
            >
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Refresh
            </Button>
            <Button
              variant="primary"
              onClick={openCreateModal}
              data-testid="rides-zones-new"
            >
              <Plus className="mr-1.5 h-4 w-4" />
              New zone
            </Button>
          </div>
        }
      />

      {error ? (
        <div
          role="alert"
          data-testid="rides-zones-error"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
        >
          <span>{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="rounded-lg p-1 hover:bg-rose-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          data-testid="rides-zones-notice"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800"
        >
          <span>{notice}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setNotice(null)}
            className="rounded-lg p-1 hover:bg-emerald-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex items-center justify-between rounded-2xl border border-emerald-200/70 bg-gradient-to-br from-emerald-50/80 to-surface px-4 py-3.5 shadow-xs">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800/80">
              Active Zones
            </div>
            <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
              <span className="text-2xl font-extrabold tracking-tight text-emerald-800">{activeCount}</span>
              <span className="text-xs font-medium text-ink-soft">/ {zones.length}</span>
            </div>
          </div>
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700">
            <ShieldCheck className="h-5 w-5" />
          </div>
        </div>
        <div className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-xs">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-mute">
              Serviceable PINs
            </div>
            <div className="mt-1 text-2xl font-extrabold tracking-tight text-ink tabular-nums">
              {totalActivePins.toLocaleString('en-IN')}
            </div>
          </div>
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <MapPin className="h-5 w-5" />
          </div>
        </div>
        <div className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-xs">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-mute">
              Cities Live
            </div>
            <div className="mt-1 text-2xl font-extrabold tracking-tight text-ink tabular-nums">
              {citiesCovered}
            </div>
          </div>
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <Globe className="h-5 w-5" />
          </div>
        </div>
        <div className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-xs">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-mute">
              Paused Zones
            </div>
            <div className="mt-1 text-2xl font-extrabold tracking-tight text-ink-soft tabular-nums">
              {inactiveCount}
            </div>
          </div>
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
            <PauseCircle className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* SuperAdmin Tenant Switcher */}
      {isSuperAdminView ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200/70 bg-emerald-50/40 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900">
              Tenant Scope
            </span>
            {(tenants.length > 0
              ? tenants
              : [{ companyId: selectedCompanyId || 'comp_demo_seed01', zoneCount: zones.length, activeCount: activeCount }]
            ).map((t) => {
              const selected = selectedCompanyId === t.companyId;
              return (
                <button
                  key={t.companyId}
                  type="button"
                  onClick={() => setSelectedCompanyId(t.companyId)}
                  className={cn(
                    'rounded-full border px-3 py-1 font-mono text-xs font-bold transition-colors',
                    selected
                      ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                      : 'border-line bg-white text-ink-soft hover:border-emerald-300 hover:text-ink',
                  )}
                >
                  {t.companyId}
                  <span className="ml-1.5 opacity-80">({t.activeCount}/{t.zoneCount})</span>
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-medium text-emerald-900/80">
            Mobile apps read <code className="font-mono font-bold">comp_demo_seed01</code>
          </span>
        </div>
      ) : null}

      {/* Main View Switcher: Ride Zones | All India PINs */}
      <div
        role="tablist"
        aria-label="Zones and pincode directory"
        className="inline-flex rounded-xl border border-line bg-surface p-1 shadow-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={pageTab === 'zones'}
          onClick={() => setPageTab('zones')}
          className={cn(
            'rounded-lg px-4 py-1.5 text-xs font-bold transition-colors',
            pageTab === 'zones'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'text-ink-soft hover:text-ink',
          )}
        >
          Ride Zones ({zones.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pageTab === 'directory'}
          onClick={() => setPageTab('directory')}
          className={cn(
            'rounded-lg px-4 py-1.5 text-xs font-bold transition-colors',
            pageTab === 'directory'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'text-ink-soft hover:text-ink',
          )}
        >
          All India PINs (19,586)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pageTab === 'requested'}
          onClick={() => setPageTab('requested')}
          className={cn(
            'rounded-lg px-4 py-1.5 text-xs font-bold transition-colors',
            pageTab === 'requested'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'text-ink-soft hover:text-ink',
          )}
        >
          Requested PINs
        </button>
      </div>

      {pageTab === 'directory' ? (
        <PincodeDirectoryPanel
          zones={zones}
          companyId={isSuperAdminView && selectedCompanyId ? selectedCompanyId : undefined}
          onZonesChanged={load}
        />
      ) : pageTab === 'requested' ? (
        <RequestedPinsPanel
          zones={zones}
          companyId={isSuperAdminView && selectedCompanyId ? selectedCompanyId : undefined}
          onZonesChanged={load}
        />
      ) : (
      /* Main CRUD Table Card */
      <Card data-testid="rides-zones-list" className="!p-0 overflow-hidden">
        {/* Toolbar: Status filter + Search + Instant PIN check */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-slate-50/60 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Filter zones by status"
              className="inline-flex rounded-xl border border-line bg-surface p-0.5"
            >
              {(
                [
                  { key: 'all', label: `All (${zones.length})` },
                  { key: 'active', label: `Active (${activeCount})` },
                  { key: 'inactive', label: `Inactive (${inactiveCount})` },
                ] as const
              ).map((item) => {
                const selected = statusFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setStatusFilter(item.key)}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                      selected
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'text-ink-soft hover:text-ink',
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-mute" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search zone, city or PIN…"
                aria-label="Search zones"
                className="!h-9 w-56 pl-8 text-xs"
              />
            </div>
          </div>

          {/* Instant PIN Coverage Checker */}
          <div
            data-testid="rides-zone-pincode-check"
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative">
              <MapPin className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-emerald-700" />
              <Input
                data-testid="rides-zone-check-input"
                value={pinCheckInput}
                onChange={(e) => setPinCheckInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Check 6-digit PIN"
                inputMode="numeric"
                aria-label="Check pincode coverage"
                className="!h-9 w-40 pl-8 font-mono text-xs"
              />
            </div>
            {cleanCheckPin.length === 6 ? (
              matchedCheckZone ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Live · {matchedCheckZone.name}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                  Not covered
                </span>
              )
            ) : null}
          </div>
        </div>

        {/* Table Body */}
        {loading ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="h-14 animate-pulse rounded-xl bg-slate-100" />
            ))}
          </div>
        ) : filteredZones.length === 0 ? (
          <div
            data-testid="rides-zones-empty"
            className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <MapPin className="h-5 w-5" />
            </div>
            <p className="text-sm font-bold text-ink">
              {zones.length === 0 ? 'No ride zones yet' : 'No matching zones'}
            </p>
            <p className="max-w-sm text-xs text-ink-soft">
              {zones.length === 0
                ? 'Create your first zone and add 6-digit pincodes to enable rides.'
                : 'Try clearing your search or switching the status filter.'}
            </p>
            {zones.length === 0 ? (
              <Button size="sm" variant="primary" onClick={openCreateModal} className="mt-2">
                <Plus className="mr-1 h-4 w-4" />
                Create first zone
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                }}
                className="mt-2"
              >
                Reset filters
              </Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-surface text-[11px] font-bold uppercase tracking-wider text-ink-mute">
                  <th className="px-4 py-3">Zone</th>
                  <th className="px-4 py-3">Serviceable PINs</th>
                  <th className="px-4 py-3">Vehicles</th>
                  <th className="px-4 py-3">Payments</th>
                  <th className="px-4 py-3">Road Cap</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60 bg-surface">
                {filteredZones.map((zone) => {
                  const pins = zone.pincodes ?? [];
                  const isToggling = togglingId === zone.zoneId;
                  return (
                    <tr
                      key={zone.zoneId}
                      data-testid={`rides-zone-row-${zone.zoneId}`}
                      className={cn(
                        'transition-colors hover:bg-slate-50/70',
                        !zone.active && 'bg-slate-50/40',
                      )}
                    >
                      <td className="px-4 py-3.5 align-middle">
                        <div className="flex items-start gap-2.5">
                          <span
                            aria-hidden="true"
                            className={cn(
                              'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                              zone.active ? 'bg-emerald-500 ring-4 ring-emerald-500/15' : 'bg-slate-300',
                            )}
                          />
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[13px] font-bold tracking-tight text-ink">
                              {zone.name}
                            </span>
                            {zone.rateCardCount === 0 ? (
                              <span className="inline-flex w-fit items-center rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                Missing rate cards
                              </span>
                            ) : null}
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-soft">
                              <span className="font-medium text-ink-soft">{zone.city}</span>
                              <span className="rounded bg-slate-100 px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-slate-600">
                                {zone.tier.replace('_', ' ')}
                              </span>
                              <span className="font-mono text-[10px] text-ink-mute">
                                {zone.zoneId}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-middle">
                        <div className="flex flex-wrap items-center gap-1">
                          {pins.slice(0, 3).map((pin) => (
                            <span
                              key={pin}
                              className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink"
                            >
                              {pin}
                            </span>
                          ))}
                          {pins.length > 3 ? (
                            <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-emerald-800">
                              +{pins.length - 3}
                            </span>
                          ) : pins.length === 0 ? (
                            <span className="text-ink-mute">None</span>
                          ) : null}
                          <button
                            type="button"
                            data-testid={`rides-zone-bulk-${zone.zoneId}`}
                            onClick={() => openPinsModal(zone, 'single')}
                            className="ml-1 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/60 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100"
                          >
                            <Layers className="h-3 w-3" />
                            Manage ({pins.length})
                          </button>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-middle">
                        <div className="flex flex-wrap gap-1">
                          {(zone.enabledVehicleClasses ?? []).map((klass) => (
                            <Badge key={klass} tone="neutral">
                              {classLabel(klass)}
                            </Badge>
                          ))}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-middle">
                        <div className="flex flex-wrap gap-1">
                          {(zone.paymentMethods ?? []).map((method) => (
                            <Badge key={method} tone="neutral">
                              {paymentLabel(method)}
                            </Badge>
                          ))}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-middle whitespace-nowrap text-ink-soft">
                        <div className="font-semibold text-ink">
                          {zone.maxRoadKm ?? '—'} km
                        </div>
                        <div className="text-[10px]">
                          Fallback: {zone.fallbackDistanceAllowed ? 'On' : 'Off'}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-middle">
                        <div className="flex items-center gap-2">
                          <Switch
                            data-testid={`rides-zone-toggle-${zone.zoneId}`}
                            checked={zone.active}
                            disabled={isToggling}
                            label={zone.active ? 'Active' : 'Inactive'}
                            onCheckedChange={() => void onToggleActive(zone)}
                          />
                        </div>
                      </td>

                      <td className="px-4 py-3 align-middle text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            data-testid={`rides-zone-dup-${zone.zoneId}`}
                            onClick={() => openDuplicateModal(zone)}
                            title="Duplicate zone"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            data-testid={`rides-zone-edit-${zone.zoneId}`}
                            onClick={() => openEditModal(zone)}
                          >
                            <Pencil className="mr-1 h-3.5 w-3.5" />
                            Edit
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      )}

      {/* Create / Edit Zone Modal — 100% Custom Styled Controls */}
      <Modal
        open={formOpen}
        onClose={closeFormModal}
        title={editingZoneId ? `Edit Zone · ${editingZoneId}` : 'Create Ride Zone'}
        wide
      >
        <form data-testid="rides-zone-form" onSubmit={onSubmitForm} className="space-y-3">
          {formError ? (
            <p
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            >
              {formError}
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-mute">
                Zone Name
              </span>
              <Input
                data-testid="rides-zone-name"
                value={form.name}
                onChange={(e) => patchForm({ name: e.target.value })}
                placeholder="Hyderabad Central"
                className="!h-10 text-sm"
                required
              />
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-mute">
                City
              </span>
              <Input
                data-testid="rides-zone-city"
                value={form.city}
                onChange={(e) => patchForm({ city: e.target.value })}
                placeholder="Hyderabad"
                className="!h-10 text-sm"
                required
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-mute">
                City Tier
              </span>
              <div
                data-testid="rides-zone-tier"
                role="radiogroup"
                aria-label="City tier"
                className="inline-flex h-10 w-full rounded-xl border border-line bg-slate-50 p-1"
              >
                {TIERS.map((tier) => {
                  const selected = form.tier === tier.key;
                  return (
                    <button
                      key={tier.key}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => patchForm({ tier: tier.key })}
                      className={cn(
                        'flex-1 rounded-lg text-xs font-bold transition-colors',
                        selected
                          ? 'bg-emerald-700 text-white shadow-xs'
                          : 'text-ink-soft hover:text-ink',
                      )}
                    >
                      {tier.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-mute">
                Max Road Distance (km)
              </span>
              <Input
                data-testid="rides-zone-max-road-km"
                value={form.maxRoadKm}
                onChange={(e) => patchForm({ maxRoadKm: e.target.value })}
                inputMode="decimal"
                placeholder="60 (optional)"
                className="!h-10 text-sm"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">
                Pincodes
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-ink-soft">
                {parseList(form.pincodesText).length} PINs
              </span>
            </div>
            <Textarea
              data-testid="rides-zone-pincodes"
              value={form.pincodesText}
              onChange={(e) => patchForm({ pincodesText: e.target.value })}
              rows={2}
              placeholder="500081, 500032, 500034"
              className="resize-none font-mono text-xs"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-ink-mute">
                Vehicle Classes
              </span>
              <div className="flex flex-wrap gap-1.5">
                {VEHICLE_CLASSES.map((klass) => {
                  const selected = form.enabledVehicleClasses.includes(klass.key);
                  return (
                    <button
                      key={klass.key}
                      type="button"
                      data-testid={`rides-zone-class-${klass.key}`}
                      aria-pressed={selected}
                      onClick={() => toggleClass(klass.key)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors',
                        selected
                          ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                          : 'border-line bg-surface text-ink-soft hover:border-emerald-300 hover:text-ink',
                      )}
                    >
                      {selected ? <Check className="h-3 w-3" /> : null}
                      {klass.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-ink-mute">
                Payment Methods
              </span>
              <div className="flex flex-wrap gap-1.5">
                {PAYMENT_METHODS.map((method) => {
                  const selected = form.paymentMethods.includes(method.key);
                  return (
                    <button
                      key={method.key}
                      type="button"
                      data-testid={`rides-zone-payment-${method.key}`}
                      aria-pressed={selected}
                      onClick={() => togglePayment(method.key)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors',
                        selected
                          ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                          : 'border-line bg-surface text-ink-soft hover:border-emerald-300 hover:text-ink',
                      )}
                    >
                      {selected ? <Check className="h-3 w-3" /> : null}
                      {method.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-slate-50/80 px-3.5 py-2.5">
            <Switch
              data-testid="rides-zone-active"
              checked={form.active}
              onCheckedChange={(checked) => patchForm({ active: checked })}
              label="Zone Active"
            />
            <Switch
              data-testid="rides-zone-fallback"
              checked={form.fallbackDistanceAllowed}
              onCheckedChange={(checked) => patchForm({ fallbackDistanceAllowed: checked })}
              label="Fallback approximate distance"
            />
          </div>

          {editingZoneId ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-emerald-200/70 bg-emerald-50/50 px-3 py-2">
              <Switch
                data-testid="rides-zone-notify-users"
                checked={form.notifyUsers}
                onCheckedChange={(checked) => patchForm({ notifyUsers: checked })}
                label="Notify customers & pilots on activation"
              />
              <Switch
                data-testid="rides-zone-force-notify"
                checked={form.forceNotify}
                onCheckedChange={(checked) => patchForm({ forceNotify: checked })}
                label="Bypass 30m cooldown"
              />
              <Switch
                data-testid="rides-zone-notify-pause"
                checked={form.notifyPause}
                onCheckedChange={(checked) => patchForm({ notifyPause: checked })}
                label="Notify on pause"
              />
            </div>
          ) : null}

          <div>
            <button
              type="button"
              onClick={() => setShowAdvancedJson((v) => !v)}
              className="text-[11px] font-bold uppercase tracking-wide text-emerald-700 hover:text-emerald-800"
            >
              {showAdvancedJson ? '− Hide advanced JSON config' : '+ Advanced launch config (optional)'}
            </button>
            {showAdvancedJson ? (
              <Textarea
                data-testid="rides-zone-launch-config"
                value={form.launchConfigText}
                onChange={(e) => patchForm({ launchConfigText: e.target.value })}
                rows={3}
                className="mt-1.5 resize-none font-mono text-xs"
                placeholder='{"launchMode":"live"}'
              />
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={closeFormModal}
              data-testid="rides-zone-cancel-edit"
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submitting} data-testid="rides-zone-submit">
              {editingZoneId ? 'Save Changes' : 'Create Zone'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Manage Pincodes Modal (Per-PIN Chips + Bulk Dry-Run) */}
      <Modal
        open={Boolean(activePinZone)}
        onClose={closePinsModal}
        title={activePinZone ? `Manage Pincodes · ${activePinZone.name}` : 'Manage Pincodes'}
        wide
      >
        {activePinZone ? (
          <div data-testid="rides-zone-bulk-pins" className="space-y-4">
            {pinModalError ? (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
              >
                {pinModalError}
              </p>
            ) : null}

            {/* Modal Tab Switcher */}
            <div className="inline-flex rounded-xl border border-line bg-slate-50 p-1">
              {(
                [
                  { key: 'single', label: `Pincodes (${(activePinZone.pincodes ?? []).length})` },
                  { key: 'bulk', label: 'Bulk Add / Remove' },
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setPinModalTab(t.key);
                    setPinModalError(null);
                  }}
                  className={cn(
                    'rounded-lg px-4 py-1.5 text-xs font-bold transition-colors',
                    pinModalTab === t.key
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-ink-soft hover:text-ink',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {pinModalTab === 'single' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={singlePinInput}
                    onChange={(e) => setSinglePinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void runSinglePin(activePinZone, singlePinInput, 'add');
                      }
                    }}
                    placeholder="Add 6-digit PIN (e.g. 500081)"
                    inputMode="numeric"
                    className="max-w-xs font-mono text-xs"
                  />
                  <Button
                    variant="primary"
                    loading={singlePinBusy === `add:${singlePinInput}`}
                    disabled={Boolean(singlePinBusy) || singlePinInput.length !== 6}
                    onClick={() => void runSinglePin(activePinZone, singlePinInput, 'add')}
                  >
                    <Plus className="mr-1 h-4 w-4" />
                    Add PIN
                  </Button>
                  <Input
                    value={singlePinFilter}
                    onChange={(e) => setSinglePinFilter(e.target.value.replace(/\D/g, ''))}
                    placeholder="Filter existing…"
                    className="ml-auto max-w-[160px] font-mono text-xs"
                  />
                </div>

                <div className="max-h-64 overflow-y-auto rounded-xl border border-line bg-slate-50/60 p-3">
                  {filteredModalPins.length === 0 ? (
                    <p className="text-center text-xs text-ink-soft py-4">
                      No pincodes match this filter.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {filteredModalPins.map((pin) => (
                        <span
                          key={pin}
                          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1 font-mono text-xs font-bold text-ink shadow-xs"
                        >
                          {pin}
                          <button
                            type="button"
                            disabled={Boolean(singlePinBusy)}
                            aria-label={`Remove pincode ${pin}`}
                            onClick={() => void runSinglePin(activePinZone, pin, 'remove')}
                            className="rounded-full p-0.5 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Custom segmented mode toggle (no native radios) */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex rounded-xl border border-line bg-slate-50 p-1">
                    {(['add', 'remove'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setBulkMode(m);
                          setBulkPreview(null);
                        }}
                        className={cn(
                          'rounded-lg px-4 py-1.5 text-xs font-bold capitalize transition-colors',
                          bulkMode === m
                            ? m === 'add'
                              ? 'bg-emerald-700 text-white'
                              : 'bg-rose-600 text-white'
                            : 'text-ink-soft hover:text-ink',
                        )}
                      >
                        {m === 'add' ? 'Add Pincodes' : 'Remove Pincodes'}
                      </button>
                    ))}
                  </div>
                  {bulkMode === 'add' ? (
                    <Switch
                      checked={bulkSkipConflicts}
                      onCheckedChange={(checked) => {
                        setBulkSkipConflicts(checked);
                        setBulkPreview(null);
                      }}
                      label="Skip conflicts (partial commit)"
                    />
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-2.5">
                  <Input
                    value={cityLookupQuery}
                    onChange={(e) => setCityLookupQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void runCityLookup();
                      }
                    }}
                    placeholder="City / district (e.g. Hyderabad, Bengaluru)"
                    aria-label="Search city or district pincodes"
                    className="!h-9 flex-1 min-w-[200px] text-xs"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={cityLookupBusy}
                    onClick={() => void runCityLookup()}
                  >
                    <Search className="mr-1 h-3.5 w-3.5" />
                    Load City PINs
                  </Button>
                  {cityLookupInfo ? (
                    <span className="w-full text-[11px] font-medium text-emerald-900">
                      {cityLookupInfo}
                    </span>
                  ) : null}
                </div>

                <Textarea
                  data-testid="rides-zone-bulk-input"
                  value={bulkText}
                  onChange={(e) => {
                    setBulkText(e.target.value);
                    setBulkPreview(null);
                  }}
                  rows={4}
                  placeholder="Paste comma, space, or newline separated 6-digit PINs: 500081, 500032, 500034"
                  className="font-mono text-xs"
                />

                {bulkPreview ? (
                  <div className="flex flex-wrap gap-2 rounded-xl border border-line bg-slate-50 p-3 text-xs">
                    {bulkMode === 'add' ? (
                      <Badge tone="ok">+{bulkPreview.added.length} to add</Badge>
                    ) : (
                      <Badge tone="warn">−{bulkPreview.removed.length} to remove</Badge>
                    )}
                    {bulkPreview.alreadyPresent.length > 0 ? (
                      <Badge tone="neutral">{bulkPreview.alreadyPresent.length} already present</Badge>
                    ) : null}
                    {bulkPreview.notPresent.length > 0 ? (
                      <Badge tone="neutral">{bulkPreview.notPresent.length} not in zone</Badge>
                    ) : null}
                    {bulkPreview.invalid.length > 0 ? (
                      <Badge tone="danger">
                        {bulkPreview.invalid.length} invalid: {bulkPreview.invalid.slice(0, 5).join(', ')}
                      </Badge>
                    ) : null}
                    {bulkPreview.conflicts.length > 0 ? (
                      <Badge tone="danger">
                        {bulkPreview.conflicts.length} conflict(s):{' '}
                        {bulkPreview.conflicts
                          .slice(0, 4)
                          .map((c) => `${c.pincode}→${c.zoneName}`)
                          .join(', ')}
                      </Badge>
                    ) : null}
                    {bulkPreview.warning === 'ZONE_EMPTY' ? (
                      <Badge tone="danger">Leaves zone with 0 PINs</Badge>
                    ) : null}
                    <Badge tone="neutral">Total after: {bulkPreview.totalPincodes}</Badge>
                  </div>
                ) : null}

                <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
                  <Button variant="secondary" disabled={bulkBusy} onClick={() => void runBulkPins(true)}>
                    Preview (dry-run)
                  </Button>
                  <Button
                    variant="primary"
                    loading={bulkBusy}
                    disabled={
                      !bulkPreview ||
                      (bulkMode === 'add'
                        ? bulkPreview.added.length === 0
                        : bulkPreview.removed.length === 0)
                    }
                    onClick={() => void runBulkPins(false)}
                  >
                    Confirm &amp; Go Live
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
