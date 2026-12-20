import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { inr } from '@/lib/format';
import {
  RIDER_PLAN_DURATION_TYPES,
  RIDER_PLAN_VEHICLE_CLASSES,
  newRiderAdminKey,
  normalizePlanCode,
  riderPlanAdminApi,
  validateRiderPlanInput,
  type RiderPlan,
  type RiderPlanInput,
} from '@/features/delivery-admin/api/delivery-riders-admin.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

interface PlanFormState {
  code: string;
  name: string;
  durationType: RiderPlanInput['durationType'];
  price: string;
  gstPct: string;
  vehicleClasses: string[];
  zoneIds: string;
  jobQuotaFairUse: string;
  commissionRate: string;
  priorityDispatchWeight: string;
  autoRenewAllowed: boolean;
  gracePeriodHours: string;
  refundPolicy: string;
  activeFrom: string;
  activeTo: string;
  active: boolean;
}

const DURATION_OPTIONS = [
  { value: 'daily', label: 'Daily (rolling 24h)' },
  { value: 'weekly', label: 'Weekly (rolling 168h)' },
  { value: 'monthly', label: 'Monthly (rolling 720h)' },
];

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.code ? `${err.code}: ` : ''}${err.message}${
      err.correlationId ? ` (ref ${err.correlationId})` : ''
    }`;
  }
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function emptyForm(): PlanFormState {
  return {
    code: '',
    name: '',
    durationType: 'daily',
    price: '399',
    gstPct: '18',
    vehicleClasses: ['2W', '3W'],
    zoneIds: '',
    jobQuotaFairUse: '50',
    commissionRate: '',
    priorityDispatchWeight: '5',
    autoRenewAllowed: false,
    gracePeriodHours: '0',
    refundPolicy: '',
    activeFrom: '',
    activeTo: '',
    active: true,
  };
}

function formFromPlan(plan: RiderPlan): PlanFormState {
  return {
    code: plan.code || '',
    name: plan.name || '',
    durationType: plan.durationType || 'monthly',
    price: String(plan.price ?? 0),
    gstPct: String(plan.gstPct ?? 0),
    vehicleClasses: Array.isArray(plan.vehicleClasses) ? plan.vehicleClasses.map(String) : [],
    zoneIds: Array.isArray(plan.zoneIds) ? plan.zoneIds.join(', ') : '',
    jobQuotaFairUse:
      plan.jobQuotaFairUse !== undefined && plan.jobQuotaFairUse !== null
        ? String(plan.jobQuotaFairUse)
        : '',
    commissionRate:
      plan.commissionRate !== undefined && plan.commissionRate !== null
        ? String(plan.commissionRate)
        : '',
    priorityDispatchWeight:
      plan.priorityDispatchWeight !== undefined && plan.priorityDispatchWeight !== null
        ? String(plan.priorityDispatchWeight)
        : '5',
    autoRenewAllowed: plan.autoRenewAllowed === true,
    gracePeriodHours:
      plan.gracePeriodHours !== undefined && plan.gracePeriodHours !== null
        ? String(plan.gracePeriodHours)
        : '0',
    refundPolicy: plan.refundPolicy || '',
    activeFrom: plan.activeFrom ? String(plan.activeFrom).slice(0, 16) : '',
    activeTo: plan.activeTo ? String(plan.activeTo).slice(0, 16) : '',
    active: plan.active !== false,
  };
}

export function RiderPlansAdminPage() {
  const toast = useToast();
  const [plans, setPlans] = useState<RiderPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<RiderPlan | null>(null);
  const [form, setForm] = useState<PlanFormState>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => newRiderAdminKey('rider-plan'));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await riderPlanAdminApi.list();
      setPlans(Array.isArray(rows) ? rows : []);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    setEditing(null);
    setFieldErrors({});
    setFormError(null);
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm());
    setFieldErrors({});
    setFormError(null);
    setIdempotencyKey(newRiderAdminKey('rider-plan'));
    setDrawerOpen(true);
  };

  const openEdit = (plan: RiderPlan) => {
    setEditing(plan);
    setForm(formFromPlan(plan));
    setFieldErrors({});
    setFormError(null);
    setDrawerOpen(true);
  };

  const toggleVehicleClass = (vehicleClass: string) => {
    setForm((prev) => ({
      ...prev,
      vehicleClasses: prev.vehicleClasses.includes(vehicleClass)
        ? prev.vehicleClasses.filter((item) => item !== vehicleClass)
        : [...prev.vehicleClasses, vehicleClass],
    }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const payload: Partial<RiderPlanInput> = {
      code: normalizePlanCode(form.code),
      name: form.name,
      durationType: form.durationType,
      price: Number(form.price),
      gstPct: Number(form.gstPct),
      vehicleClasses: form.vehicleClasses,
      zoneIds: form.zoneIds
        .split(/[\s,;]+/)
        .map((zone) => zone.trim())
        .filter(Boolean),
      ...(form.jobQuotaFairUse.trim() !== '' ? { jobQuotaFairUse: Number(form.jobQuotaFairUse) } : {}),
      ...(form.commissionRate.trim() !== '' ? { commissionRate: Number(form.commissionRate) } : {}),
      ...(form.priorityDispatchWeight.trim() !== ''
        ? { priorityDispatchWeight: Number(form.priorityDispatchWeight) }
        : {}),
      autoRenewAllowed: form.autoRenewAllowed,
      gracePeriodHours: Number(form.gracePeriodHours || 0),
      refundPolicy: form.refundPolicy,
      ...(form.activeFrom.trim() ? { activeFrom: form.activeFrom.trim() } : {}),
      ...(form.activeTo.trim() ? { activeTo: form.activeTo.trim() } : {}),
      active: form.active,
    };
    const validation = validateRiderPlanInput(payload);
    setFieldErrors((validation as any).errors ?? {});
    if (!validation.ok || !validation.value) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const saved = editing
        ? await riderPlanAdminApi.update(editing.planId, validation.value)
        : await riderPlanAdminApi.create(validation.value, idempotencyKey);
      toast(editing ? `Plan ${saved.name} updated` : `Plan ${saved.name} created`, 'ok');
      if (!editing) setIdempotencyKey(newRiderAdminKey('rider-plan'));
      closeDrawer();
      await load();
    } catch (err) {
      const message = errorText(err);
      setFormError(message);
      toast(message, 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 pb-16 md:p-6">
      <PageHeader
        title="Rider plans"
        description="Manage Daily, Weekly and Monthly rider plans with rolling duration, GST totals, vehicle classes, zone coverage, fair-use quota, commission and priority weight."
        actions={
          <>
            <Button variant="secondary" loading={loading} onClick={() => void load()} data-testid="plans-refresh">
              Refresh plans
            </Button>
            <Button onClick={openCreate} data-testid="plan-new">
              New plan
            </Button>
          </>
        }
      />

      {error && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Loading rider plans">
          {Array.from({ length: 3 }).map((_, index) => (
            <Card key={index}>
              <Skeleton className="h-5 w-32" />
              <Skeleton className="mt-3 h-20 w-full" />
            </Card>
          ))}
        </div>
      ) : plans.length === 0 && !error ? (
        <Card>
          <p className="text-sm text-ink-soft">No rider plans configured yet. Create the first plan to start onboarding riders.</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="plans-list">
          {plans.map((plan) => (
            <div key={plan.planId} data-testid={`plan-row-${plan.planId}`}>
              <Card className="flex h-full flex-col justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <CardTitle>{plan.name}</CardTitle>
                      <CardDescription>
                        <span className="font-mono">{plan.code}</span> · {plan.durationType}
                        {plan.durationHours ? ` (${plan.durationHours}h)` : ''}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone={plan.active !== false ? 'ok' : 'neutral'}>
                        {plan.active !== false ? 'Active' : 'Inactive'}
                      </Badge>
                      {plan.autoRenewAllowed && <Badge tone="info">Auto-renew</Badge>}
                    </div>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg border border-line p-2.5">
                      <dt className="text-ink-mute">Price + GST</dt>
                      <dd className="font-bold text-ink">{inr(Number(plan.totalPrice ?? plan.price ?? 0))}</dd>
                      <div className="text-[10px] text-ink-mute">
                        Base {inr(Number(plan.price ?? 0))} + {Number(plan.gstPct ?? 0)}% GST
                      </div>
                    </div>
                    <div className="rounded-lg border border-line p-2.5">
                      <dt className="text-ink-mute">Fair-use quota</dt>
                      <dd className="font-bold text-ink">{plan.jobQuotaFairUse ?? 50} jobs</dd>
                      <div className="text-[10px] text-ink-mute">
                        Priority {plan.priorityDispatchWeight ?? 5}
                        {plan.commissionRate !== undefined ? ` · commission ${plan.commissionRate}%` : ''}
                      </div>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(plan.vehicleClasses || []).map((vehicleClass) => (
                      <Badge key={vehicleClass} tone="info">
                        {vehicleClass}
                      </Badge>
                    ))}
                    {plan.zoneIds?.length ? (
                      <Badge tone="neutral">{plan.zoneIds.length} zone{plan.zoneIds.length === 1 ? '' : 's'}</Badge>
                    ) : (
                      <Badge tone="neutral">All zones</Badge>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-line pt-3">
                  <span className="text-[11px] text-ink-mute">
                    Grace {plan.gracePeriodHours ?? 0}h
                    {plan.activeFrom ? ` · from ${String(plan.activeFrom).slice(0, 10)}` : ''}
                    {plan.activeTo ? ` · to ${String(plan.activeTo).slice(0, 10)}` : ''}
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => openEdit(plan)} data-testid={`plan-edit-${plan.planId}`}>
                    Edit plan
                  </Button>
                </div>
              </Card>
            </div>
          ))}
        </div>
      )}

      <Drawer
        open={drawerOpen}
        onClose={closeDrawer}
        title={editing ? `Edit ${editing.name}` : 'New rider plan'}
        className="max-w-xl"
      >
        <form onSubmit={submit} className="space-y-4" data-testid="plan-form">
          {formError && (
            <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formError}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="plan-code" className="mb-1 block text-xs font-semibold text-ink">
                Plan code
              </label>
              <Input
                id="plan-code"
                value={form.code}
                onChange={(event) => setForm((prev) => ({ ...prev, code: event.target.value }))}
                placeholder="DAILY_SAVER"
                error={fieldErrors.code}
                disabled={submitting || Boolean(editing)}
              />
            </div>
            <div>
              <label htmlFor="plan-name" className="mb-1 block text-xs font-semibold text-ink">
                Plan name
              </label>
              <Input
                id="plan-name"
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                placeholder="Daily Saver"
                error={fieldErrors.name}
                disabled={submitting}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="plan-duration" className="mb-1 block text-xs font-semibold text-ink">
                Duration type
              </label>
              <Select
                id="plan-duration"
                value={form.durationType}
                onChange={(value) => setForm((prev) => ({ ...prev, durationType: value as RiderPlanInput['durationType'] }))}
                options={DURATION_OPTIONS}
                error={fieldErrors.durationType}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="plan-grace" className="mb-1 block text-xs font-semibold text-ink">
                Grace period (hours)
              </label>
              <Input
                id="plan-grace"
                type="number"
                min={0}
                max={720}
                value={form.gracePeriodHours}
                onChange={(event) => setForm((prev) => ({ ...prev, gracePeriodHours: event.target.value }))}
                error={fieldErrors.gracePeriodHours}
                disabled={submitting}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="plan-price" className="mb-1 block text-xs font-semibold text-ink">
                Base price (INR)
              </label>
              <Input
                id="plan-price"
                type="number"
                min={0}
                step="0.01"
                value={form.price}
                onChange={(event) => setForm((prev) => ({ ...prev, price: event.target.value }))}
                error={fieldErrors.price}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="plan-gst" className="mb-1 block text-xs font-semibold text-ink">
                GST %
              </label>
              <Input
                id="plan-gst"
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={form.gstPct}
                onChange={(event) => setForm((prev) => ({ ...prev, gstPct: event.target.value }))}
                error={fieldErrors.gstPct}
                disabled={submitting}
              />
            </div>
          </div>
          <div>
            <div className="mb-1 text-xs font-semibold text-ink">Vehicle classes</div>
            <div role="group" aria-label="Plan vehicle classes" className="flex flex-wrap gap-2">
              {RIDER_PLAN_VEHICLE_CLASSES.map((vehicleClass) => (
                <button
                  key={vehicleClass}
                  type="button"
                  aria-pressed={form.vehicleClasses.includes(vehicleClass)}
                  onClick={() => toggleVehicleClass(vehicleClass)}
                  disabled={submitting}
                  className={`min-h-10 rounded-lg border px-3 text-xs font-semibold transition ${
                    form.vehicleClasses.includes(vehicleClass)
                      ? 'border-brand-500 bg-brand-50 text-brand-800'
                      : 'border-line bg-surface text-ink-soft hover:border-brand-300'
                  }`}
                >
                  {vehicleClass}
                </button>
              ))}
            </div>
            {fieldErrors.vehicleClasses && <p className="mt-1 text-xs text-rose-700">{fieldErrors.vehicleClasses}</p>}
          </div>
          <div>
            <label htmlFor="plan-zones" className="mb-1 block text-xs font-semibold text-ink">
              Zone IDs (comma separated, empty = all zones)
            </label>
            <Input
              id="plan-zones"
              value={form.zoneIds}
              onChange={(event) => setForm((prev) => ({ ...prev, zoneIds: event.target.value }))}
              placeholder="zone_blr, zone_mys"
              error={fieldErrors.zoneIds}
              disabled={submitting}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="plan-quota" className="mb-1 block text-xs font-semibold text-ink">
                Fair-use quota
              </label>
              <Input
                id="plan-quota"
                type="number"
                min={0}
                max={1000}
                value={form.jobQuotaFairUse}
                onChange={(event) => setForm((prev) => ({ ...prev, jobQuotaFairUse: event.target.value }))}
                error={fieldErrors.jobQuotaFairUse}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="plan-commission" className="mb-1 block text-xs font-semibold text-ink">
                Commission % (optional)
              </label>
              <Input
                id="plan-commission"
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={form.commissionRate}
                onChange={(event) => setForm((prev) => ({ ...prev, commissionRate: event.target.value }))}
                error={fieldErrors.commissionRate}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="plan-priority" className="mb-1 block text-xs font-semibold text-ink">
                Priority weight
              </label>
              <Input
                id="plan-priority"
                type="number"
                min={0}
                max={10}
                step="0.1"
                value={form.priorityDispatchWeight}
                onChange={(event) => setForm((prev) => ({ ...prev, priorityDispatchWeight: event.target.value }))}
                error={fieldErrors.priorityDispatchWeight}
                disabled={submitting}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="plan-active-from" className="mb-1 block text-xs font-semibold text-ink">
                Active from (optional ISO date)
              </label>
              <Input
                id="plan-active-from"
                value={form.activeFrom}
                onChange={(event) => setForm((prev) => ({ ...prev, activeFrom: event.target.value }))}
                placeholder="2026-12-20T00:00"
                error={fieldErrors.activeFrom}
                disabled={submitting}
              />
            </div>
            <div>
              <label htmlFor="plan-active-to" className="mb-1 block text-xs font-semibold text-ink">
                Active to (optional ISO date)
              </label>
              <Input
                id="plan-active-to"
                value={form.activeTo}
                onChange={(event) => setForm((prev) => ({ ...prev, activeTo: event.target.value }))}
                placeholder="2027-01-20T00:00"
                error={fieldErrors.activeTo}
                disabled={submitting}
              />
            </div>
          </div>
          <div>
            <label htmlFor="plan-refund-policy" className="mb-1 block text-xs font-semibold text-ink">
              Refund policy (optional)
            </label>
            <Textarea
              id="plan-refund-policy"
              value={form.refundPolicy}
              onChange={(event) => setForm((prev) => ({ ...prev, refundPolicy: event.target.value }))}
              maxLength={500}
              disabled={submitting}
            />
          </div>
          <div className="flex flex-wrap gap-4">
            <Checkbox
              id="plan-auto-renew"
              label="Allow auto-renew"
              checked={form.autoRenewAllowed}
              onChange={(event) => setForm((prev) => ({ ...prev, autoRenewAllowed: event.target.checked }))}
              disabled={submitting}
            />
            <Checkbox
              id="plan-active"
              label="Plan active"
              checked={form.active}
              onChange={(event) => setForm((prev) => ({ ...prev, active: event.target.checked }))}
              disabled={submitting}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <span className="text-[10px] text-ink-mute">
              {editing ? 'Update uses PATCH /admin/rider-plans/:id' : `Idempotency-Key: ${idempotencyKey.slice(0, 24)}…`}
            </span>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={closeDrawer} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting} data-testid="plan-submit">
                {editing ? 'Save plan' : 'Create plan'}
              </Button>
            </div>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
