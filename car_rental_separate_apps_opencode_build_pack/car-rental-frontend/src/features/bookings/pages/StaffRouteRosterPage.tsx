import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { api, ApiError } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Badge } from '@/shared/components/ui/Badge';
import { Modal } from '@/shared/components/ui/Modal';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { useServiceOfferings } from '@/features/catalog/hooks/useServiceOfferings';
import { assetClassLabel, tripTypeLabel } from '@/features/catalog/taxonomy';
import { tripDefinitionsFromResponse, tripTypeDisplayLabel } from '@/features/catalog/tenant-catalog';

const STAFF_TRIP_TYPES = ['staff-route', 'employee-shuttle'];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toLocalInput(value?: string | Date | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultStartLocal(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(8, 0, 0, 0);
  return toLocalInput(date);
}

function parseLines(text: string): string[] {
  return String(text || '')
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseManifestText(text: string): Array<{ name: string; phone?: string }> {
  return parseLines(text)
    .map((line) => {
      const [name, phone] = line.split(',').map((part) => part.trim());
      return { name: name || '', ...(phone ? { phone } : {}) };
    })
    .filter((passenger) => Boolean(passenger.name));
}

function stopsTextFromTemplate(template: any): string {
  const raw = template?.stops ?? template?.trip?.stops ?? [];
  if (!Array.isArray(raw)) return '';
  return raw
    .map((stop: any) =>
      typeof stop === 'string'
        ? stop
        : String(stop?.name ?? stop?.label ?? stop?.stop ?? ''),
    )
    .filter(Boolean)
    .join('\n');
}

function manifestTextFromTemplate(template: any): string {
  const raw = template?.manifest ?? template?.trip?.manifest ?? [];
  if (!Array.isArray(raw)) return '';
  return raw
    .map((passenger: any) => {
      if (typeof passenger === 'string') return passenger;
      return [passenger?.name, passenger?.phone].filter(Boolean).join(', ');
    })
    .filter(Boolean)
    .join('\n');
}

interface RosterBooking {
  _id: string;
  bookingNumber: string;
  status: string;
  scheduledAt?: string | null;
  pickup?: string | null;
  drop?: string | null;
  routeName?: string | null;
  passengers: number;
  manifestCount: number;
  stopsCount: number;
  vehicleId?: string | null;
  vehiclePlate?: string | null;
  driverId?: string | null;
  driverName?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  assignmentState: 'assigned' | 'partial' | 'unassigned';
}

interface RosterSeries {
  _id: string;
  branchId?: string | null;
  name: string;
  status: string;
  frequency: string;
  interval: number;
  count: number;
  generatedCount: number;
  startAt?: string | null;
  lastRunAt?: string | null;
  lastError?: string | null;
  nextRunAt?: string | null;
  routeName: string;
  pickup: string;
  drop: string;
  stops: string[];
  manifest: Array<{ name: string; phone?: string }>;
  manifestCount: number;
  assetClass: string;
  rentalModel: string;
  tripType: string;
  packageId?: string | null;
  customerId?: string | null;
  template: Record<string, any>;
  bookings: RosterBooking[];
}

interface RosterResponse {
  generatedAt: string;
  series: RosterSeries[];
  totals: {
    series: number;
    active: number;
    paused: number;
    cancelled: number;
    bookings: number;
    unassignedBookings: number;
  };
}

interface EditFormState {
  name: string;
  routeName: string;
  pickup: string;
  drop: string;
  stopsText: string;
  manifestText: string;
  packageId: string;
  customerId: string;
  frequency: string;
  interval: string;
  count: string;
  startAt: string;
}

function assignmentBadge(state: RosterBooking['assignmentState']) {
  if (state === 'assigned') return <Badge tone="ok">Assigned</Badge>;
  if (state === 'partial') return <Badge tone="warn">Partially assigned</Badge>;
  return <Badge tone="neutral">Unassigned</Badge>;
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

export function StaffRouteRosterPage() {
  const can = useCan();
  const toast = useToast();
  const qc = useQueryClient();
  const { activeBranchId } = useBranchStore();
  const [statusFilter, setStatusFilter] = useState('all');
  const [editing, setEditing] = useState<RosterSeries | null>(null);
  const [form, setForm] = useState({
    name: '',
    branchId: '',
    serviceKey: '',
    tripType: '',
    assetClass: '',
    routeName: '',
    pickup: '',
    drop: '',
    stopsText: '',
    manifestText: '',
    packageId: '',
    customerId: '',
    frequency: 'weekly',
    interval: '1',
    count: '3',
    startAt: defaultStartLocal(),
    generateNow: true,
  });
  const [editForm, setEditForm] = useState<EditFormState>({
    name: '',
    routeName: '',
    pickup: '',
    drop: '',
    stopsText: '',
    manifestText: '',
    packageId: '',
    customerId: '',
    frequency: 'weekly',
    interval: '1',
    count: '3',
    startAt: '',
  });

  const { data: catalogue } = useServiceOfferings();
  const tripDefinitions = useMemo(
    () => tripDefinitionsFromResponse(catalogue?.tripTypes, catalogue?.offerings ?? []),
    [catalogue],
  );
  const staffServices = useMemo(
    () =>
      (catalogue?.offerings ?? [])
        .filter(
          (offering) =>
            offering.enabled && offering.tripTypes.some((code) => STAFF_TRIP_TYPES.includes(code)),
        )
        .map((offering) => ({
          offering,
          tripTypes: offering.tripTypes.filter((code) => STAFF_TRIP_TYPES.includes(code)),
        }))
        .filter((entry) => entry.tripTypes.length > 0 && entry.offering.assetClasses.length > 0),
    [catalogue],
  );
  const branchQuery = activeBranchId && activeBranchId !== 'all' ? `branchId=${encodeURIComponent(activeBranchId)}` : '';
  const { data: branches = [] } = useQuery({
    queryKey: ['staff-route-branches'],
    queryFn: () =>
      api<any>('/branches')
        .then((res: any) => (Array.isArray(res) ? res : res?.data ?? []))
        .catch(() => []),
    enabled: can('bookings.view') || can('settings.manage'),
  });
  const { data: packages = [] } = useQuery({
    queryKey: ['staff-route-packages', activeBranchId],
    queryFn: () =>
      api<any[]>(`/packages${branchQuery ? `?${branchQuery}` : ''}`).catch(() => []),
    enabled: can('bookings.view') || can('quotes.view'),
  });
  const { data: customers = [] } = useQuery({
    queryKey: ['staff-route-customers'],
    queryFn: () =>
      api<any>('/customers?page=1&limit=100')
        .then((res: any) => (Array.isArray(res) ? res : res?.data ?? []))
        .catch(() => []),
    enabled: can('bookings.view') || can('customers.view'),
  });
  const params = new URLSearchParams();
  if (statusFilter !== 'all') params.set('status', statusFilter);
  if (activeBranchId && activeBranchId !== 'all') params.set('branchId', activeBranchId);
  const rosterQuery = useQuery({
    queryKey: ['staff-route-roster', statusFilter, activeBranchId],
    queryFn: () =>
      api<RosterResponse>(
        `/recurring-bookings/roster${params.toString() ? `?${params.toString()}` : ''}`,
      ),
    enabled: can('bookings.view'),
  });

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['staff-route-roster'] }),
      qc.invalidateQueries({ queryKey: ['recurring-bookings'] }),
    ]);
  };

  const createMutation = useMutation({
    mutationFn: (payload: any) =>
      api<any>('/recurring-bookings', { method: 'POST', body: payload }),
    onSuccess: async (result: any) => {
      const generated = result?.generated?.length ?? 0;
      const conflicts = result?.conflicts?.length ?? 0;
      toast(
        generated || conflicts
          ? `Route series created · ${generated} trip(s) generated${conflicts ? ` · ${conflicts} conflict(s)` : ''}`
          : 'Route series created',
        conflicts ? 'danger' : 'ok',
      );
      setForm((prev) => ({
        ...prev,
        name: '',
        routeName: '',
        pickup: '',
        drop: '',
        stopsText: '',
        manifestText: '',
        packageId: '',
        customerId: '',
        generateNow: true,
      }));
      await invalidate();
    },
    onError: (err: unknown) =>
      toast(err instanceof ApiError ? err.message : 'Could not create staff route series', 'danger'),
  });
  const generateMutation = useMutation({
    mutationFn: (id: string) =>
      api<any>(`/recurring-bookings/${id}/generate`, { method: 'POST', body: {} }),
    onSuccess: async (result: any) => {
      const generated = result?.generated?.length ?? 0;
      const conflicts = result?.conflicts?.length ?? 0;
      toast(
        `Generated ${generated} trip(s)${conflicts ? ` · ${conflicts} conflict(s)` : ''}`,
        conflicts ? 'danger' : 'ok',
      );
      await invalidate();
    },
    onError: (err: unknown) =>
      toast(err instanceof ApiError ? err.message : 'Could not generate trips', 'danger'),
  });
  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'paused' }) =>
      api<any>(`/recurring-bookings/${id}`, { method: 'PATCH', body: { status } }),
    onSuccess: async (_result, vars) => {
      toast(vars.status === 'paused' ? 'Route paused' : 'Route resumed', 'ok');
      await invalidate();
    },
    onError: (err: unknown) =>
      toast(err instanceof ApiError ? err.message : 'Could not update route status', 'danger'),
  });
  const cancelMutation = useMutation({
    mutationFn: (id: string) => api<any>(`/recurring-bookings/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast('Route series cancelled', 'ok');
      await invalidate();
    },
    onError: (err: unknown) =>
      toast(err instanceof ApiError ? err.message : 'Could not cancel route series', 'danger'),
  });
  const editMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: any }) =>
      api<any>(`/recurring-bookings/${id}`, { method: 'PATCH', body: payload }),
    onSuccess: async () => {
      toast('Route series updated', 'ok');
      setEditing(null);
      await invalidate();
    },
    onError: (err: unknown) =>
      toast(err instanceof ApiError ? err.message : 'Could not update route series', 'danger'),
  });

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;

  const effectiveBranchId =
    form.branchId ||
    (activeBranchId && activeBranchId !== 'all' ? activeBranchId : String(branches[0]?._id || ''));
  const selectedEntry =
    staffServices.find(
      (entry) =>
        `${entry.offering.rentalModel}|${entry.tripTypes[0]}` === form.serviceKey,
    ) ?? staffServices[0];
  const selectedOffering = selectedEntry?.offering;
  const tripTypeChoices = selectedEntry?.tripTypes ?? [];
  const effectiveTripType = tripTypeChoices.includes(form.tripType)
    ? form.tripType
    : tripTypeChoices[0] ?? '';
  const assetClassChoices = selectedOffering?.assetClasses ?? [];
  const effectiveAssetClass = assetClassChoices.includes(form.assetClass as any)
    ? form.assetClass
    : assetClassChoices[0] ?? '';
  const serviceSelectValue = selectedEntry
    ? `${selectedEntry.offering.rentalModel}|${selectedEntry.tripTypes[0]}`
    : '';

  const packagesFor = (rentalModel: string, assetClass: string) =>
    (packages ?? []).filter(
      (pkg: any) =>
        pkg.rentalModel === rentalModel &&
        String(pkg.assetClass ?? 'car') === String(assetClass),
    );
  const createPackageOptions = [
    { value: '', label: 'Ad-hoc / rate-card pricing (no package)' },
    ...packagesFor(selectedOffering?.rentalModel ?? '', effectiveAssetClass).map((pkg: any) => ({
      value: String(pkg._id),
      label: `${pkg.name} · ₹${Number(pkg.basePrice ?? 0).toLocaleString('en-IN')}`,
    })),
  ];
  const customerOptions = [
    { value: '', label: 'No customer (internal staff roster)' },
    ...(customers ?? []).map((customer: any) => ({
      value: String(customer._id),
      label: `${customer.name}${customer.phone ? ` · ${customer.phone}` : ''}`,
    })),
  ];

  const createRoute = () => {
    if (!selectedOffering) {
      toast('Enable a staff-transport service in Settings → Services & pricing first', 'danger');
      return;
    }
    if (!form.name.trim()) {
      toast('Series name is required', 'danger');
      return;
    }
    if (!form.routeName.trim() || !form.pickup.trim() || !form.drop.trim()) {
      toast('Route / shift name, pickup and drop are required', 'danger');
      return;
    }
    if (!effectiveBranchId) {
      toast('Select a branch for this route roster', 'danger');
      return;
    }
    const manifest = parseManifestText(form.manifestText);
    if (!manifest.length) {
      toast('Add at least one passenger to the manifest', 'danger');
      return;
    }
    const stops = parseLines(form.stopsText).map((name) => ({ name }));
    const start = new Date(form.startAt);
    if (Number.isNaN(start.getTime())) {
      toast('Choose a valid first occurrence date and time', 'danger');
      return;
    }
    const packageId = createPackageOptions.some((option) => option.value === form.packageId)
      ? form.packageId
      : '';
    const template: Record<string, any> = {
      bookingType: 'one-way',
      assetClass: effectiveAssetClass,
      rentalModel: selectedOffering.rentalModel,
      tripType: effectiveTripType,
      withDriver: true,
      manifest,
      stops,
      trip: {
        pickup: form.pickup.trim(),
        drop: form.drop.trim(),
        routeName: form.routeName.trim(),
        passengers: manifest.length,
        stops,
      },
      ...(packageId ? { packageId } : {}),
      ...(form.customerId ? { customerId: form.customerId } : {}),
    };
    createMutation.mutate({
      name: form.name.trim(),
      branchId: effectiveBranchId,
      frequency: form.frequency,
      interval: Number(form.interval) || 1,
      count: Number(form.count) || 3,
      startAt: start.toISOString(),
      generateNow: form.generateNow,
      template,
    });
  };

  const openEdit = (series: RosterSeries) => {
    setEditing(series);
    setEditForm({
      name: series.name,
      routeName: series.routeName,
      pickup: series.pickup,
      drop: series.drop,
      stopsText: stopsTextFromTemplate(series.template),
      manifestText: manifestTextFromTemplate(series.template),
      packageId: series.packageId ? String(series.packageId) : '',
      customerId: series.customerId ? String(series.customerId) : '',
      frequency: series.frequency,
      interval: String(series.interval || 1),
      count: String(series.count || 1),
      startAt: toLocalInput(series.startAt),
    });
  };

  const saveEdit = () => {
    if (!editing) return;
    if (!editForm.name.trim()) {
      toast('Series name is required', 'danger');
      return;
    }
    if (!editForm.routeName.trim() || !editForm.pickup.trim() || !editForm.drop.trim()) {
      toast('Route / shift name, pickup and drop are required', 'danger');
      return;
    }
    const manifest = parseManifestText(editForm.manifestText);
    if (!manifest.length) {
      toast('Add at least one passenger to the manifest', 'danger');
      return;
    }
    const start = new Date(editForm.startAt);
    if (Number.isNaN(start.getTime())) {
      toast('Choose a valid first occurrence date and time', 'danger');
      return;
    }
    const stops = parseLines(editForm.stopsText).map((name) => ({ name }));
    const baseTemplate = editing.template && typeof editing.template === 'object' ? editing.template : {};
    const editPackages = packagesFor(editing.rentalModel, editing.assetClass);
    const packageId = editPackages.some((pkg: any) => String(pkg._id) === editForm.packageId)
      ? editForm.packageId
      : '';
    const template: Record<string, any> = {
      ...baseTemplate,
      manifest,
      stops,
      ...(packageId ? { packageId } : {}),
      ...(editForm.customerId ? { customerId: editForm.customerId } : {}),
      trip: {
        ...(baseTemplate.trip || {}),
        pickup: editForm.pickup.trim(),
        drop: editForm.drop.trim(),
        routeName: editForm.routeName.trim(),
        passengers: manifest.length,
        stops,
      },
    };
    if (!packageId) delete template.packageId;
    if (!editForm.customerId) delete template.customerId;
    editMutation.mutate({
      id: editing._id,
      payload: {
        name: editForm.name.trim(),
        frequency: editForm.frequency,
        interval: Number(editForm.interval) || 1,
        count: Number(editForm.count) || 1,
        startAt: start.toISOString(),
        template,
      },
    });
  };

  const toggleStatus = (series: RosterSeries) => {
    statusMutation.mutate({
      id: series._id,
      status: series.status === 'paused' ? 'active' : 'paused',
    });
  };

  const cancelRoute = (series: RosterSeries) => {
    if (!window.confirm(`Cancel the staff route series "${series.name}"? Existing trips stay in the roster.`)) {
      return;
    }
    cancelMutation.mutate(series._id);
  };

  const editPackageOptions = editing
    ? [
        { value: '', label: 'Ad-hoc / rate-card pricing (no package)' },
        ...packagesFor(editing.rentalModel, editing.assetClass).map((pkg: any) => ({
          value: String(pkg._id),
          label: `${pkg.name} · ₹${Number(pkg.basePrice ?? 0).toLocaleString('en-IN')}`,
        })),
      ]
    : [{ value: '', label: 'Ad-hoc / rate-card pricing (no package)' }];

  const data = rosterQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Staff route roster"
        description="Build weekly or monthly staff transport routes with stops and passenger manifests, generate the trip roster, and track vehicle/driver assignment for every shift."
      />

      {data && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card className="p-4" data-testid="staff-route-total-series">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Route series</p>
            <p className="mt-1 text-2xl font-bold text-ink">{data.totals.series}</p>
          </Card>
          <Card className="p-4" data-testid="staff-route-total-active">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Active routes</p>
            <p className="mt-1 text-2xl font-bold text-ink">{data.totals.active}</p>
          </Card>
          <Card className="p-4" data-testid="staff-route-total-bookings">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Roster trips</p>
            <p className="mt-1 text-2xl font-bold text-ink">{data.totals.bookings}</p>
          </Card>
          <Card className="p-4" data-testid="staff-route-total-unassigned">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">Unassigned trips</p>
            <p className="mt-1 text-2xl font-bold text-amber-700">{data.totals.unassignedBookings}</p>
          </Card>
        </div>
      )}

      <Card data-testid="staff-route-create-card">
        <CardTitle>New staff route series</CardTitle>
        {!selectedOffering ? (
          <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            No enabled staff-transport service is available. Enable <strong>Bus &amp; staff transport</strong> or{' '}
            <strong>Corporate &amp; employee transport</strong> in{' '}
            <Link to="/admin/settings/services" className="font-semibold underline">
              Settings → Services &amp; pricing
            </Link>{' '}
            to create staff route rosters.
          </p>
        ) : (
          <div className="mt-3 space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              <div>
                <label htmlFor="staff-route-branch" className="field-label">Branch *</label>
                <Select
                  id="staff-route-branch"
                  value={effectiveBranchId}
                  onChange={(value) => setForm({ ...form, branchId: value, packageId: '' })}
                  options={branches.map((branch: any) => ({
                    value: String(branch._id),
                    label: branch.name,
                  }))}
                  placeholder=""
                />
              </div>
              <div>
                <label htmlFor="staff-route-service" className="field-label">Service *</label>
                <Select
                  id="staff-route-service"
                  value={serviceSelectValue}
                  onChange={(value) =>
                    setForm({ ...form, serviceKey: value, tripType: '', assetClass: '', packageId: '' })
                  }
                  options={staffServices.map((entry) => ({
                    value: `${entry.offering.rentalModel}|${entry.tripTypes[0]}`,
                    label: entry.offering.label,
                  }))}
                  placeholder=""
                />
              </div>
              <div>
                <label htmlFor="staff-route-trip-type" className="field-label">Trip type *</label>
                <Select
                  id="staff-route-trip-type"
                  value={effectiveTripType}
                  onChange={(value) => setForm({ ...form, tripType: value })}
                  options={tripTypeChoices.map((code) => ({
                    value: code,
                    label: tripTypeDisplayLabel(tripDefinitions, code) || tripTypeLabel(code),
                  }))}
                  placeholder=""
                />
              </div>
              <div>
                <label htmlFor="staff-route-asset-class" className="field-label">Vehicle type *</label>
                <Select
                  id="staff-route-asset-class"
                  value={effectiveAssetClass}
                  onChange={(value) => setForm({ ...form, assetClass: value, packageId: '' })}
                  options={assetClassChoices.map((code) => ({
                    value: code,
                    label: assetClassLabel(code),
                  }))}
                  placeholder=""
                />
              </div>
              <div>
                <label htmlFor="staff-route-name" className="field-label">Series name *</label>
                <Input
                  id="staff-route-name"
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder="e.g. Morning Shift Staff Bus"
                />
              </div>
              <div className="md:col-span-2">
                <label htmlFor="staff-route-route-name" className="field-label">Route / shift name *</label>
                <Input
                  id="staff-route-route-name"
                  value={form.routeName}
                  onChange={(event) => setForm({ ...form, routeName: event.target.value })}
                  placeholder="e.g. Morning shift · Miyapur → Hitech City"
                />
              </div>
              <div>
                <label htmlFor="staff-route-pickup" className="field-label">Pickup *</label>
                <Input
                  id="staff-route-pickup"
                  value={form.pickup}
                  onChange={(event) => setForm({ ...form, pickup: event.target.value })}
                  placeholder="e.g. Miyapur"
                />
              </div>
              <div>
                <label htmlFor="staff-route-drop" className="field-label">Drop *</label>
                <Input
                  id="staff-route-drop"
                  value={form.drop}
                  onChange={(event) => setForm({ ...form, drop: event.target.value })}
                  placeholder="e.g. Hitech City"
                />
              </div>
              <div>
                <label htmlFor="staff-route-package" className="field-label">Package</label>
                <Select
                  id="staff-route-package"
                  value={
                    createPackageOptions.some((option) => option.value === form.packageId)
                      ? form.packageId
                      : ''
                  }
                  onChange={(value) => setForm({ ...form, packageId: value })}
                  options={createPackageOptions}
                  placeholder=""
                />
              </div>
              <div>
                <label htmlFor="staff-route-customer" className="field-label">Customer (optional)</label>
                <Select
                  id="staff-route-customer"
                  value={form.customerId}
                  onChange={(value) => setForm({ ...form, customerId: value })}
                  options={customerOptions}
                  placeholder=""
                />
              </div>
              <div className="md:col-span-2">
                <label htmlFor="staff-route-stops" className="field-label">Route stops (one per line)</label>
                <Textarea
                  id="staff-route-stops"
                  rows={2}
                  value={form.stopsText}
                  onChange={(event) => setForm({ ...form, stopsText: event.target.value })}
                  placeholder={'Kukatpally\nMadhapur'}
                />
              </div>
              <div className="md:col-span-3">
                <label htmlFor="staff-route-manifest" className="field-label">
                  Passenger manifest * <span className="font-normal text-ink-mute">(one per line: Name, Phone)</span>
                </label>
                <Textarea
                  id="staff-route-manifest"
                  rows={3}
                  value={form.manifestText}
                  onChange={(event) => setForm({ ...form, manifestText: event.target.value })}
                  placeholder={'Asha Rao, 9876500001\nRavi Kumar, 9876500002'}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
              <div>
                <label htmlFor="staff-route-frequency" className="field-label">Frequency *</label>
                <Select
                  id="staff-route-frequency"
                  value={form.frequency}
                  onChange={(value) => setForm({ ...form, frequency: value })}
                  options={[
                    { value: 'weekly', label: 'Weekly' },
                    { value: 'monthly', label: 'Monthly' },
                  ]}
                  placeholder=""
                />
              </div>
              <div>
                <label htmlFor="staff-route-interval" className="field-label">Every (interval) *</label>
                <Input
                  id="staff-route-interval"
                  type="number"
                  min={1}
                  max={12}
                  value={form.interval}
                  onChange={(event) => setForm({ ...form, interval: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="staff-route-count" className="field-label">Occurrences *</label>
                <Input
                  id="staff-route-count"
                  type="number"
                  min={1}
                  max={52}
                  value={form.count}
                  onChange={(event) => setForm({ ...form, count: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="staff-route-start" className="field-label">First trip date &amp; time *</label>
                <Input
                  id="staff-route-start"
                  type="datetime-local"
                  value={form.startAt}
                  onChange={(event) => setForm({ ...form, startAt: event.target.value })}
                />
              </div>
              <div className="flex items-end">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink-soft">
                  <input
                    id="staff-route-generate-now"
                    type="checkbox"
                    className="h-4 w-4 accent-brand-600"
                    checked={form.generateNow}
                    onChange={(event) => setForm({ ...form, generateNow: event.target.checked })}
                  />
                  Generate trips now
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-mute">
                Each generated trip is a confirmed booking carrying the route name, stops and manifest.
              </p>
              <Button
                data-testid="staff-route-create"
                loading={createMutation.isPending}
                onClick={createRoute}
              >
                Create route roster
              </Button>
            </div>
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-ink">Route roster</h2>
        <div className="w-52">
          <label htmlFor="staff-route-status-filter" className="sr-only">Status filter</label>
          <Select
            id="staff-route-status-filter"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'active', label: 'Active' },
              { value: 'paused', label: 'Paused' },
              { value: 'cancelled', label: 'Cancelled' },
            ]}
            placeholder=""
          />
        </div>
      </div>

      {rosterQuery.isLoading && <Skeleton className="h-64 w-full" />}
      {rosterQuery.error && (
        <ErrorState error={rosterQuery.error} onRetry={() => void rosterQuery.refetch()} />
      )}

      {data && !rosterQuery.isLoading && (
        <div className="space-y-4">
          {data.series.length === 0 ? (
            <Card className="p-6 text-center" data-testid="staff-route-empty">
              <CardTitle>No staff route series yet</CardTitle>
              <p className="mt-1 text-sm text-ink-soft">
                Create a weekly or monthly staff route above. Generated trips will appear here with
                dates, vehicles, drivers and passenger modes.
              </p>
            </Card>
          ) : (
            data.series.map((series) => (
              <Card key={series._id} data-testid={`staff-route-card-${series._id}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle>{series.name}</CardTitle>
                      <Badge
                        tone={
                          series.status === 'active' ? 'ok' : series.status === 'paused' ? 'warn' : 'neutral'
                        }
                      >
                        {series.status}
                      </Badge>
                      <Badge tone="info">
                        {series.frequency === 'monthly' ? 'Monthly' : 'Weekly'}
                        {series.interval > 1 ? ` · every ${series.interval}` : ''}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm font-medium text-ink-soft">{series.routeName}</p>
                    <p className="mt-0.5 text-xs text-ink-mute">
                      {series.pickup} → {series.drop} · {series.assetClass} · {series.tripType} ·{' '}
                      {series.generatedCount}/{series.count} trips generated
                    </p>
                    <p className="mt-0.5 text-xs text-ink-mute">
                      {series.manifestCount} passenger{series.manifestCount === 1 ? '' : 's'} on manifest
                      {series.stops.length > 0
                        ? ` · ${series.stops.length} stop${series.stops.length === 1 ? '' : 's'}: ${series.stops.join(', ')}`
                        : ''}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-mute">
                      {series.nextRunAt
                        ? `Next run ${formatDateTime(series.nextRunAt)}`
                        : series.generatedCount >= series.count
                          ? 'All scheduled trips generated'
                          : 'No next run scheduled'}
                      {series.lastRunAt ? ` · Last generated ${formatDateTime(series.lastRunAt)}` : ''}
                    </p>
                    {series.lastError && (
                      <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">
                        {series.lastError}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {series.status === 'active' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        data-testid={`staff-route-generate-${series._id}`}
                        disabled={series.generatedCount >= series.count}
                        loading={generateMutation.isPending}
                        onClick={() => generateMutation.mutate(series._id)}
                      >
                        Generate trips
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid={`staff-route-edit-${series._id}`}
                      onClick={() => openEdit(series)}
                    >
                      Edit route
                    </Button>
                    {series.status !== 'cancelled' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        data-testid={`staff-route-toggle-${series._id}`}
                        loading={statusMutation.isPending}
                        onClick={() => toggleStatus(series)}
                      >
                        {series.status === 'paused' ? 'Resume route' : 'Pause route'}
                      </Button>
                    )}
                    {series.status !== 'cancelled' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-testid={`staff-route-cancel-${series._id}`}
                        loading={cancelMutation.isPending}
                        onClick={() => cancelRoute(series)}
                      >
                        <span className="text-danger">Cancel route</span>
                      </Button>
                    )}
                  </div>
                </div>

                <div className="mt-4 border-t border-line pt-3">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-ink-mute">
                    Generated trips ({series.bookings.length})
                  </h3>
                  {series.bookings.length === 0 ? (
                    <p
                      className="mt-2 rounded-lg border border-dashed border-line px-3 py-2 text-xs text-ink-mute"
                      data-testid={`staff-route-empty-${series._id}`}
                    >
                      No trips generated yet. Use “Generate trips” to create the scheduled roster
                      bookings.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {series.bookings.map((trip) => (
                        <li
                          key={trip._id}
                          data-testid={`staff-route-trip-${trip._id}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-ink">
                                {formatDateTime(trip.scheduledAt)}
                              </span>
                              <Link
                                to={`/admin/bookings/${trip._id}`}
                                className="font-mono font-semibold text-brand-700 hover:underline"
                              >
                                {trip.bookingNumber}
                              </Link>
                              <Badge tone={trip.status === 'Confirmed' ? 'ok' : 'neutral'}>
                                {trip.status}
                              </Badge>
                              {assignmentBadge(trip.assignmentState)}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-3 text-ink-mute">
                              <span>
                                {trip.pickup || series.pickup} → {trip.drop || series.drop}
                              </span>
                              <span>
                                {trip.manifestCount} manifest · {trip.passengers} passenger
                                {trip.passengers === 1 ? '' : 's'}
                              </span>
                              <span>
                                Vehicle: {trip.vehiclePlate || 'Unassigned'}
                              </span>
                              <span>Driver: {trip.driverName || 'Unassigned'}</span>
                              {trip.customerName && <span>Customer: {trip.customerName}</span>}
                            </div>
                          </div>
                          <Link
                            to={`/admin/bookings/${trip._id}`}
                            className="font-semibold text-brand-700 hover:underline"
                          >
                            Open trip →
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      <Modal open={editing !== null} onClose={() => setEditing(null)} title="Edit staff route" wide>
        {editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="staff-route-edit-name" className="field-label">Series name *</label>
                <Input
                  id="staff-route-edit-name"
                  value={editForm.name}
                  onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="staff-route-edit-route-name" className="field-label">Route / shift name *</label>
                <Input
                  id="staff-route-edit-route-name"
                  value={editForm.routeName}
                  onChange={(event) => setEditForm({ ...editForm, routeName: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="staff-route-edit-pickup" className="field-label">Pickup *</label>
                <Input
                  id="staff-route-edit-pickup"
                  value={editForm.pickup}
                  onChange={(event) => setEditForm({ ...editForm, pickup: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="staff-route-edit-drop" className="field-label">Drop *</label>
                <Input
                  id="staff-route-edit-drop"
                  value={editForm.drop}
                  onChange={(event) => setEditForm({ ...editForm, drop: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="staff-route-edit-package" className="field-label">Package</label>
                <Select
                  id="staff-route-edit-package"
                  value={
                    editPackageOptions.some((option) => option.value === editForm.packageId)
                      ? editForm.packageId
                      : ''
                  }
                  onChange={(value) => setEditForm({ ...editForm, packageId: value })}
                  options={editPackageOptions}
                  placeholder=""
                />
              </div>
              <div>
                <label htmlFor="staff-route-edit-customer" className="field-label">Customer</label>
                <Select
                  id="staff-route-edit-customer"
                  value={editForm.customerId}
                  onChange={(value) => setEditForm({ ...editForm, customerId: value })}
                  options={customerOptions}
                  placeholder=""
                />
              </div>
            </div>
            <div>
              <label htmlFor="staff-route-edit-stops" className="field-label">Route stops (one per line)</label>
              <Textarea
                id="staff-route-edit-stops"
                rows={2}
                value={editForm.stopsText}
                onChange={(event) => setEditForm({ ...editForm, stopsText: event.target.value })}
              />
            </div>
            <div>
              <label htmlFor="staff-route-edit-manifest" className="field-label">
                Passenger manifest * (one per line: Name, Phone)
              </label>
              <Textarea
                id="staff-route-edit-manifest"
                rows={3}
                value={editForm.manifestText}
                onChange={(event) => setEditForm({ ...editForm, manifestText: event.target.value })}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label htmlFor="staff-route-edit-frequency" className="field-label">Frequency</label>
                <Select
                  id="staff-route-edit-frequency"
                  value={editForm.frequency}
                  onChange={(value) => setEditForm({ ...editForm, frequency: value })}
                  options={[
                    { value: 'weekly', label: 'Weekly' },
                    { value: 'monthly', label: 'Monthly' },
                  ]}
                  placeholder=""
                />
              </div>
              <div>
                <label htmlFor="staff-route-edit-interval" className="field-label">Every (interval)</label>
                <Input
                  id="staff-route-edit-interval"
                  type="number"
                  min={1}
                  max={12}
                  value={editForm.interval}
                  onChange={(event) => setEditForm({ ...editForm, interval: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="staff-route-edit-count" className="field-label">Occurrences</label>
                <Input
                  id="staff-route-edit-count"
                  type="number"
                  min={1}
                  max={52}
                  value={editForm.count}
                  onChange={(event) => setEditForm({ ...editForm, count: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="staff-route-edit-start" className="field-label">First trip date &amp; time</label>
                <Input
                  id="staff-route-edit-start"
                  type="datetime-local"
                  value={editForm.startAt}
                  onChange={(event) => setEditForm({ ...editForm, startAt: event.target.value })}
                />
              </div>
            </div>
            <p className="rounded-md bg-brand-50 p-3 text-xs text-brand-700">
              Changes apply to future trip generation; already-generated trips keep their original
              route, stops and manifest.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button
                data-testid="staff-route-edit-save"
                loading={editMutation.isPending}
                onClick={saveEdit}
              >
                Save route
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
