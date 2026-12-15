import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { packagesApi } from '@/features/bookings/api/bookings.api';
import { useBranchStore } from '@/app/branch-store';
import { useCan } from '@/app/permissions';
import { relayApi, type RelayHub } from '@/features/relay/api/relay.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';

function rowsOf<T = any>(value: any): T[] {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

function toLocalInput(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultStart() {
  const date = new Date(Date.now() + 24 * 3_600_000);
  date.setMinutes(0, 0, 0);
  return date;
}

interface LegForm {
  fromHubId: string;
  toHubId: string;
  pickupAddress: string;
  dropoffAddress: string;
  scheduledAt: string;
  estimatedHours: number;
  estimatedKm: number;
}

function initialLegs(): LegForm[] {
  const start = defaultStart();
  const second = new Date(start.getTime() + 4 * 3_600_000 + 45 * 60_000);
  return [
    {
      fromHubId: '',
      toHubId: '',
      pickupAddress: '',
      dropoffAddress: '',
      scheduledAt: toLocalInput(start),
      estimatedHours: 4,
      estimatedKm: 200,
    },
    {
      fromHubId: '',
      toHubId: '',
      pickupAddress: '',
      dropoffAddress: '',
      scheduledAt: toLocalInput(second),
      estimatedHours: 4,
      estimatedKm: 200,
    },
  ];
}

export function RelayDispatchPage() {
  const can = useCan();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { activeBranchId } = useBranchStore();
  const [hubForm, setHubForm] = useState({
    name: '',
    code: '',
    city: '',
    address: '',
    bufferMinutes: 30,
  });
  const [branchId, setBranchId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [packageId, setPackageId] = useState('');
  const [notes, setNotes] = useState('');
  const [legs, setLegs] = useState<LegForm[]>(initialLegs);
  const [formError, setFormError] = useState<string | null>(null);

  const hubsQuery = useQuery({ queryKey: ['relay-hubs'], queryFn: () => relayApi.listHubs() });
  const journeysQuery = useQuery({
    queryKey: ['relay-journeys'],
    queryFn: () => relayApi.listJourneys({ limit: 25 }),
  });
  const branchesQuery = useQuery({
    queryKey: ['relay-branches'],
    queryFn: () => api<any[]>('/branches'),
  });
  const customersQuery = useQuery({
    queryKey: ['relay-customers'],
    queryFn: () => api<any>('/customers?limit=100'),
  });
  const packagesQuery = useQuery({
    queryKey: ['relay-packages', branchId],
    queryFn: () => packagesApi.list(branchId || undefined),
  });

  const hubs = rowsOf<RelayHub>(hubsQuery.data);
  const branches = rowsOf(branchesQuery.data);
  const customers = rowsOf(customersQuery.data);
  const packages = rowsOf(packagesQuery.data).filter((pkg: any) => pkg.active !== false);

  useEffect(() => {
    if (branchId) return;
    const active = activeBranchId && activeBranchId !== 'all' ? activeBranchId : '';
    if (active) {
      setBranchId(active);
      return;
    }
    if (branches.length > 0) setBranchId(String(branches[0]._id || branches[0].id || ''));
  }, [activeBranchId, branchId, branches]);

  const activeHubs = useMemo(() => hubs.filter((hub) => hub.active), [hubs]);

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['relay-hubs'] }),
      qc.invalidateQueries({ queryKey: ['relay-journeys'] }),
    ]);
  };

  const createHub = useMutation({
    mutationFn: () =>
      relayApi.createHub({
        name: hubForm.name.trim(),
        code: hubForm.code.trim(),
        city: hubForm.city.trim() || undefined,
        address: hubForm.address.trim(),
        bufferMinutes: Number(hubForm.bufferMinutes) || 30,
      }),
    onSuccess: async () => {
      toast('Relay hub created', 'ok');
      setHubForm({ name: '', code: '', city: '', address: '', bufferMinutes: 30 });
      await invalidate();
    },
    onError: (err: any) => toast(err?.message || 'Could not create relay hub', 'danger'),
  });

  const disableHub = useMutation({
    mutationFn: (id: string) => relayApi.disableHub(id),
    onSuccess: async () => {
      toast('Relay hub disabled', 'ok');
      await invalidate();
    },
    onError: (err: any) => toast(err?.message || 'Could not disable relay hub', 'danger'),
  });

  const createJourney = useMutation({
    mutationFn: () => {
      if (!customerId) throw new Error('Select a customer');
      if (!packageId) throw new Error('Select a rental package');
      if (legs.length < 2) throw new Error('Add at least two legs');
      return relayApi.createJourney({
        branchId: branchId || undefined,
        customerId,
        packageId,
        notes: notes.trim() || undefined,
        estimatedKm: legs.reduce((sum, leg) => sum + (Number(leg.estimatedKm) || 0), 0),
        estimatedHours: legs.reduce((sum, leg) => sum + (Number(leg.estimatedHours) || 0), 0),
        legs: legs.map((leg) => ({
          fromHubId: leg.fromHubId || undefined,
          toHubId: leg.toHubId || undefined,
          pickupAddress: leg.pickupAddress.trim() || undefined,
          dropoffAddress: leg.dropoffAddress.trim() || undefined,
          scheduledAt: new Date(leg.scheduledAt).toISOString(),
          estimatedHours: Number(leg.estimatedHours) || 4,
          estimatedKm: Number(leg.estimatedKm) || 0,
        })),
      });
    },
    onSuccess: async (created) => {
      toast(`Relay journey ${created.booking?.bookingNumber || ''} created`, 'ok');
      setFormError(null);
      await invalidate();
      const id = created.booking?._id;
      if (id) navigate(`/admin/bookings/${id}`);
    },
    onError: (err: any) => {
      const message = err?.message || 'Could not create relay journey';
      setFormError(message);
      toast(message, 'danger');
    },
  });

  const updateLeg = (index: number, patch: Partial<LegForm>) => {
    setLegs((prev) => {
      const next = prev.map((leg, idx) => (idx === index ? { ...leg, ...patch } : leg));
      // Keep the handoff hub aligned when the previous leg's destination hub changes.
      if (index < next.length - 1 && patch.toHubId !== undefined) {
        next[index + 1] = { ...next[index + 1], fromHubId: patch.toHubId };
      }
      return next;
    });
  };

  const addLeg = () => {
    setLegs((prev) => {
      if (prev.length >= 8) return prev;
      const last = prev[prev.length - 1];
      const nextStart = new Date(new Date(last.scheduledAt).getTime() + (Number(last.estimatedHours) || 4) * 3_600_000 + 45 * 60_000);
      return [
        ...prev,
        {
          fromHubId: last.toHubId || '',
          toHubId: '',
          pickupAddress: '',
          dropoffAddress: '',
          scheduledAt: toLocalInput(nextStart),
          estimatedHours: 4,
          estimatedKm: 200,
        },
      ];
    });
  };

  const removeLeg = (index: number) => {
    setLegs((prev) => (prev.length <= 2 ? prev : prev.filter((_, idx) => idx !== index)));
  };

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;

  const journeys = journeysQuery.data?.data || [];
  const canManageSettings = can('settings.manage');
  const canCreate = can('bookings.create');

  return (
    <div className="space-y-5" data-testid="relay-dispatch-page">
      <PageHeader
        title="Relay Dispatch"
        description="Configure intercity relay hubs and dispatch multi-leg chauffeur journeys with per-leg handoffs."
        actions={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void hubsQuery.refetch();
              void journeysQuery.refetch();
            }}
          >
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card>
          <CardTitle>Create relay journey</CardTitle>
          <CardDescription>
            One parent booking and invoice is created; each leg is dispatched independently.
          </CardDescription>
          {!canCreate ? (
            <p className="mt-3 text-sm text-ink-mute">You need bookings.create permission to create relay journeys.</p>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="field-label" htmlFor="relay-branch">Branch</label>
                  <select
                    id="relay-branch"
                    className="input h-11 w-full"
                    value={branchId}
                    onChange={(event) => {
                      setBranchId(event.target.value);
                      setPackageId('');
                    }}
                    data-testid="relay-branch"
                  >
                    <option value="">Select branch</option>
                    {branches.map((branch: any) => (
                      <option key={String(branch._id || branch.id)} value={String(branch._id || branch.id)}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label" htmlFor="relay-package">Rental package</label>
                  <select
                    id="relay-package"
                    className="input h-11 w-full"
                    value={packageId}
                    onChange={(event) => setPackageId(event.target.value)}
                    data-testid="relay-package"
                  >
                    <option value="">Select package</option>
                    {packages.map((pkg: any) => (
                      <option key={String(pkg._id)} value={String(pkg._id)}>
                        {pkg.name} · {pkg.hours || pkg.km || 'custom'} · {inr(Number(pkg.basePrice || 0))}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="field-label" htmlFor="relay-customer">Customer</label>
                  <select
                    id="relay-customer"
                    className="input h-11 w-full"
                    value={customerId}
                    onChange={(event) => setCustomerId(event.target.value)}
                    data-testid="relay-customer"
                  >
                    <option value="">Select customer</option>
                    {customers.map((customer: any) => (
                      <option key={String(customer._id)} value={String(customer._id)}>
                        {customer.name} · {customer.phone || customer.email || ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                {legs.map((leg, index) => (
                  <div
                    key={index}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2"
                    data-testid={`relay-leg-row-${index}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        Leg {index + 1}
                      </span>
                      {legs.length > 2 && (
                        <button
                          type="button"
                          className="text-xs font-semibold text-rose-700"
                          onClick={() => removeLeg(index)}
                        >
                          Remove leg
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <label className="field-label" htmlFor={`relay-from-hub-${index}`}>From relay hub (optional)</label>
                        <select
                          id={`relay-from-hub-${index}`}
                          data-testid={`relay-from-hub-${index}`}
                          className="input h-11 w-full"
                          value={leg.fromHubId}
                          onChange={(event) => updateLeg(index, { fromHubId: event.target.value })}
                        >
                          <option value="">Origin pickup address</option>
                          {activeHubs.map((hub) => (
                            <option key={hub._id} value={hub._id}>
                              {hub.name} ({hub.code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="field-label" htmlFor={`relay-to-hub-${index}`}>To relay hub (optional)</label>
                        <select
                          id={`relay-to-hub-${index}`}
                          data-testid={`relay-to-hub-${index}`}
                          className="input h-11 w-full"
                          value={leg.toHubId}
                          onChange={(event) => updateLeg(index, { toHubId: event.target.value })}
                        >
                          <option value="">Final dropoff address</option>
                          {activeHubs.map((hub) => (
                            <option key={hub._id} value={hub._id}>
                              {hub.name} ({hub.code})
                            </option>
                          ))}
                        </select>
                      </div>
                      {!leg.fromHubId && (
                        <div>
                          <label className="field-label" htmlFor={`relay-pickup-${index}`}>Pickup address</label>
                          <Input
                            id={`relay-pickup-${index}`}
                            data-testid={`relay-pickup-${index}`}
                            value={leg.pickupAddress}
                            onChange={(event) => updateLeg(index, { pickupAddress: event.target.value })}
                            placeholder="Origin pickup point"
                          />
                        </div>
                      )}
                      {!leg.toHubId && (
                        <div>
                          <label className="field-label" htmlFor={`relay-dropoff-${index}`}>Dropoff address</label>
                          <Input
                            id={`relay-dropoff-${index}`}
                            data-testid={`relay-dropoff-${index}`}
                            value={leg.dropoffAddress}
                            onChange={(event) => updateLeg(index, { dropoffAddress: event.target.value })}
                            placeholder="Final destination"
                          />
                        </div>
                      )}
                      <div>
                        <label className="field-label" htmlFor={`relay-scheduled-${index}`}>Scheduled departure</label>
                        <Input
                          id={`relay-scheduled-${index}`}
                          data-testid={`relay-scheduled-${index}`}
                          type="datetime-local"
                          value={leg.scheduledAt}
                          onChange={(event) => updateLeg(index, { scheduledAt: event.target.value })}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="field-label" htmlFor={`relay-hours-${index}`}>Hours</label>
                          <Input
                            id={`relay-hours-${index}`}
                            data-testid={`relay-hours-${index}`}
                            type="number"
                            min={1}
                            value={leg.estimatedHours}
                            onChange={(event) => updateLeg(index, { estimatedHours: Number(event.target.value) })}
                          />
                        </div>
                        <div>
                          <label className="field-label" htmlFor={`relay-km-${index}`}>Km</label>
                          <Input
                            id={`relay-km-${index}`}
                            data-testid={`relay-km-${index}`}
                            type="number"
                            min={0}
                            value={leg.estimatedKm}
                            onChange={(event) => updateLeg(index, { estimatedKm: Number(event.target.value) })}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={addLeg} disabled={legs.length >= 8} data-testid="relay-add-leg">
                  Add leg
                </Button>
                <div className="min-w-[220px] flex-1">
                  <label className="field-label" htmlFor="relay-notes">Notes</label>
                  <Input
                    id="relay-notes"
                    data-testid="relay-notes"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="Optional operations notes"
                  />
                </div>
              </div>

              {formError && (
                <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs font-semibold text-rose-800" data-testid="relay-create-error">
                  {formError}
                </p>
              )}
              <Button
                loading={createJourney.isPending}
                onClick={() => createJourney.mutate()}
                data-testid="relay-create-journey"
              >
                Create relay journey
              </Button>
              {activeHubs.length === 0 && (
                <p className="text-xs font-medium text-amber-700">
                  No active relay hubs yet. Add a hub below or enter matching pickup/dropoff addresses for a manual handoff.
                </p>
              )}
            </div>
          )}
        </Card>

        <Card>
          <CardTitle>Relay hubs</CardTitle>
          <CardDescription>Handoff points, contact details and transfer buffers shared by all relay journeys.</CardDescription>
          {canManageSettings && (
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="field-label" htmlFor="hub-name">Hub name</label>
                <Input id="hub-name" data-testid="hub-name" value={hubForm.name} onChange={(e) => setHubForm({ ...hubForm, name: e.target.value })} placeholder="Nagpur Relay Hub" />
              </div>
              <div>
                <label className="field-label" htmlFor="hub-code">Hub code</label>
                <Input id="hub-code" data-testid="hub-code" value={hubForm.code} onChange={(e) => setHubForm({ ...hubForm, code: e.target.value })} placeholder="NAG" />
              </div>
              <div>
                <label className="field-label" htmlFor="hub-city">City</label>
                <Input id="hub-city" data-testid="hub-city" value={hubForm.city} onChange={(e) => setHubForm({ ...hubForm, city: e.target.value })} placeholder="Nagpur" />
              </div>
              <div>
                <label className="field-label" htmlFor="hub-buffer">Buffer (minutes)</label>
                <Input id="hub-buffer" data-testid="hub-buffer" type="number" min={0} value={hubForm.bufferMinutes} onChange={(e) => setHubForm({ ...hubForm, bufferMinutes: Number(e.target.value) })} />
              </div>
              <div className="sm:col-span-2">
                <label className="field-label" htmlFor="hub-address">Address</label>
                <Input id="hub-address" data-testid="hub-address" value={hubForm.address} onChange={(e) => setHubForm({ ...hubForm, address: e.target.value })} placeholder="Wardha Road, Nagpur" />
              </div>
              <div className="sm:col-span-2">
                <Button
                  size="sm"
                  loading={createHub.isPending}
                  disabled={!hubForm.name.trim() || !hubForm.code.trim() || !hubForm.address.trim()}
                  onClick={() => createHub.mutate()}
                  data-testid="hub-create"
                >
                  Add relay hub
                </Button>
              </div>
            </div>
          )}
          <div className="mt-4 space-y-2" data-testid="relay-hubs-list">
            {hubsQuery.isLoading && <Skeleton className="h-20 w-full" />}
            {!hubsQuery.isLoading && hubs.length === 0 && (
              <p className="text-sm text-ink-mute">No relay hubs configured yet.</p>
            )}
            {hubs.map((hub) => (
              <div key={hub._id} className="flex items-start justify-between gap-3 rounded-xl border border-line p-3" data-testid="relay-hub-row">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">{hub.name}</span>
                    <Badge tone={hub.active ? 'ok' : 'neutral'}>{hub.code}</Badge>
                    {!hub.active && <Badge tone="danger">Inactive</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">
                    {hub.address}{hub.city ? ` · ${hub.city}` : ''} · buffer {hub.bufferMinutes} min
                  </p>
                </div>
                {canManageSettings && hub.active && (
                  <Button size="sm" variant="ghost" onClick={() => disableHub.mutate(hub._id)}>
                    Disable
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card>
        <CardTitle>Recent relay journeys</CardTitle>
        <CardDescription>Parent bookings with their child legs, tracking state and handoffs.</CardDescription>
        {journeysQuery.isLoading && <Skeleton className="mt-4 h-32 w-full" />}
        {journeysQuery.error && <div className="mt-4"><ErrorState error={journeysQuery.error} onRetry={() => void journeysQuery.refetch()} /></div>}
        {!journeysQuery.isLoading && journeys.length === 0 && (
          <p className="mt-4 text-sm text-ink-mute">No relay journeys created yet.</p>
        )}
        <div className="mt-4 space-y-2">
          {journeys.map((journey: any) => {
            const legs = Array.isArray(journey.legs) ? journey.legs : [];
            return (
              <div
                key={String(journey._id)}
                className="flex flex-col gap-3 rounded-xl border border-line p-3 md:flex-row md:items-center md:justify-between"
                data-testid="relay-journey-row"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-extrabold text-slate-900">{journey.bookingNumber}</span>
                    <StatusBadge status={journey.status} />
                    <Badge tone="info">{legs.length} legs</Badge>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">
                    {journey.trip?.pickup} &rarr; {journey.trip?.drop} · {journey.customer?.name || 'Customer'} · {inr(Number(journey.pricingSnapshot?.total || 0))}
                  </p>
                  <p className="mt-0.5 text-[11px] text-ink-mute">
                    {legs.map((leg: any) => `L${leg.legNumber}: ${leg.status}`).join(' · ')}
                  </p>
                </div>
                <Link
                  to={`/admin/bookings/${journey._id}`}
                  className="inline-flex h-11 items-center justify-center rounded-md bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"
                  data-testid="relay-journey-link"
                >
                  Open journey
                </Link>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
