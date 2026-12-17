import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { packagesApi } from '@/features/bookings/api/bookings.api';
import { PackageForm, type PackageFormValues } from '@/features/bookings/components/PackageForm';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Combobox } from '@/shared/components/ui/Combobox';
import { Drawer } from '@/shared/components/ui/Drawer';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';
import { inr } from '@/lib/format';
import type { RentalPackage } from '@/features/bookings/types';
import { useServiceOfferings } from '@/features/catalog/hooks/useServiceOfferings';
import { packageBookability } from '@/features/catalog/bookability';
import { assetClassLabel, rentalModelLabel } from '@/features/catalog/taxonomy';
import { collectTripTypeDefinitions, offeringForModel, tripTypeDisplayLabel } from '@/features/catalog/tenant-catalog';

/** Effective per-day cost of a plan (base spread over its days + driver/day). */
export function planPerDay(p: RentalPackage): { basePerDay: number; driverPerDay: number } {
  const days = Math.max(1, Math.ceil((p.hours || 0) / 24) || 1);
  return { basePerDay: Math.round(p.basePrice / days), driverPerDay: p.driverPerDay ?? 0 };
}

export function PackagesPage() {
  const can = useCan();
  const toast = useToast();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<RentalPackage | null>(null);
  const [vehicleId, setVehicleId] = useState('');
  const canManage = can('settings.manage');
  const { data: catalogue } = useServiceOfferings();
  const offerings = catalogue?.offerings ?? [];
  const tripDefinitions = collectTripTypeDefinitions(offerings);
  const modelLabelFor = (code?: string) =>
    code ? offeringForModel(offerings, code)?.label || rentalModelLabel(code) : 'No rental model';
  const tripLabelFor = (code?: string) =>
    code ? tripTypeDisplayLabel(tripDefinitions, code) : 'All trip types';
  const { activeBranchId, activeBranchName } = useBranchStore();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['packages', 'all', activeBranchId],
    queryFn: () => packagesApi.listAll(activeBranchId),
    enabled: can('quotes.view') || canManage,
  });

  const { data: vehicles } = useQuery({
    queryKey: ['lookup', 'vehicles', activeBranchId],
    queryFn: () =>
      api<{ success: boolean; data: { _id: string; registrationNumber: string; model?: string; categoryId?: string }[] }>(
        `/vehicles?page=1&limit=200${activeBranchId && activeBranchId !== 'all' ? `&branchId=${activeBranchId}` : ''}`,
      ).then((r) => r.data),
    enabled: can('vehicles.view'),
  });

  const selectedVehicle = (vehicles ?? []).find((v) => v._id === vehicleId);
  const plans = (data ?? []).filter((p: any) => {
    if (selectedVehicle?.categoryId) {
      const norm = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const a = norm(p.vehicleCategory);
      const b = norm(selectedVehicle.categoryId);
      const overlap =
        !p.vehicleCategory ||
        !selectedVehicle.categoryId ||
        (a && b && (a.includes(b) || b.includes(a)));
      if (!overlap) return false;
    }
    if (activeBranchId === 'all') return true;
    if (p.branchId) return p.branchId.toLowerCase() === activeBranchId.toLowerCase();
    return true;
  });

  const save = useMutation({
    mutationFn: ({ id, values }: { id?: string; values: PackageFormValues }) =>
      id ? packagesApi.update(id, values) : packagesApi.create(values),
    onSuccess: async (_, { id }) => {
      toast(id ? 'Plan updated' : 'Plan created', 'ok');
      await qc.invalidateQueries({ queryKey: ['packages'] });
      setCreating(false);
      setEditing(null);
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Save failed', 'danger'),
  });

  const [deleting, setDeleting] = useState<RentalPackage | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => packagesApi.remove(id),
    onSuccess: async () => {
      toast('Plan deleted', 'ok');
      await qc.invalidateQueries({ queryKey: ['packages'] });
      setDeleting(null);
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Delete failed', 'danger'),
  });

  if (!can('quotes.view') && !canManage) return <AccessDenied permission="quotes.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Packages & plans"
        description={`Base hours, base KM and extra rates per category — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            {canManage ? <Button onClick={() => setCreating(true)}>New plan</Button> : undefined}
          </div>
        }
      />
      {can('vehicles.view') && (vehicles ?? []).length > 0 && (
        <div className="card max-w-xl p-4">
          <span className="field-label">See plans for a vehicle</span>
          <Combobox
            label="Vehicle"
            value={vehicleId}
            onChange={setVehicleId}
            placeholder="All categories"
            options={(vehicles ?? []).map((v) => ({
              value: v._id,
              label: `${v.registrationNumber}${v.model ? ` · ${v.model}` : ''} · ${v.categoryId ?? 'no category'}`,
            }))}
          />
          {selectedVehicle && (
            <p className="mt-2 text-sm text-ink-soft">
              Showing {plans.length} plan{plans.length === 1 ? '' : 's'} for {selectedVehicle.categoryId ?? 'uncategorized'} vehicles.
              {vehicleId && <button type="button" onClick={() => setVehicleId('')} className="ml-2 font-semibold text-brand-700 hover:underline">Clear</button>}
            </p>
          )}
        </div>
      )}
      {plans.length === 0 ? (
        <EmptyState
          title="No plans yet"
          description={
            selectedVehicle
              ? `No plans for ${selectedVehicle.categoryId ?? 'this category'} — create one or clear the vehicle filter.`
              : 'Create your first pricing plan — bookings without a plan price at ₹0.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((p) => {
            const perDay = planPerDay(p);
            const bookability = offerings.length ? packageBookability(p, offerings) : null;
            const notBookable = Boolean(bookability && !bookability.bookable && p.active !== false);
            return (
            <Card key={p._id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle>{p.name}</CardTitle>
                  <CardDescription>{p.vehicleCategory}</CardDescription>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Badge tone={p.active === false ? 'neutral' : 'ok'}>{p.active === false ? 'Hidden' : 'Live'}</Badge>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="pkg-targeting-badges">
                <span data-testid="pkg-model-badge">
                  <Badge tone="info">{modelLabelFor(p.rentalModel)}</Badge>
                </span>
                <span data-testid="pkg-asset-badge">
                  <Badge tone="neutral">{assetClassLabel(p.assetClass ?? 'car')}</Badge>
                </span>
                <span data-testid="pkg-trip-badge">
                  <Badge tone="neutral">{tripLabelFor(p.tripType)}</Badge>
                </span>
                {notBookable && (
                  <span title={bookability?.reason ?? undefined} data-testid="pkg-not-bookable-badge">
                    <Badge tone="danger">Not bookable</Badge>
                  </span>
                )}
              </div>
              {notBookable && (
                <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] leading-snug text-rose-700">
                  {bookability?.reason}
                </p>
              )}
              <dl className="mt-3 space-y-1.5 text-sm">
                <div className="flex justify-between"><dt className="text-ink-mute">Base</dt><dd className="font-bold">{inr(p.basePrice)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-mute">Includes</dt><dd>{p.hours}h · {p.km}km</dd></div>
                <div className="flex justify-between"><dt className="text-ink-mute">Per day cost</dt><dd>{inr(perDay.basePerDay)}/day</dd></div>
                <div className="flex justify-between"><dt className="text-ink-mute">Extra KM</dt><dd>{inr(p.extraKmRate)}/km</dd></div>
                <div className="flex justify-between"><dt className="text-ink-mute">Extra hour</dt><dd>{inr(p.extraHourRate)}/hr</dd></div>
                <div className="flex justify-between"><dt className="text-ink-mute">Driver allowance</dt><dd>{inr(p.driverAllowance ?? 0)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-mute">Driver per day</dt><dd className="font-semibold">{inr(perDay.driverPerDay)}/day</dd></div>
              </dl>
              {canManage && (
                <div className="mt-3 flex gap-2 border-t border-line pt-3">
                  <Button variant="secondary" size="sm" onClick={() => setEditing(p)}>
                    Edit plan
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleting(p)}>
                    <span className="text-danger">Delete</span>
                  </Button>
                </div>
              )}
            </Card>
            );
          })}
        </div>
      )}
      <Drawer open={creating} onClose={() => setCreating(false)} title="New plan">
        {offerings.length === 0 ? (
          <p className="text-sm text-ink-mute">Loading your service catalogue…</p>
        ) : (
          <PackageForm
            offerings={offerings}
            onSave={(values) => save.mutate({ values })}
            saving={save.isPending}
          />
        )}
      </Drawer>
      <Drawer open={editing !== null} onClose={() => setEditing(null)} title={`Edit ${editing?.name ?? ''}`}>
        {editing && (
          <PackageForm
            key={editing._id}
            pkg={editing}
            offerings={offerings}
            onSave={(values) => save.mutate({ id: editing._id, values })}
            saving={save.isPending}
          />
        )}
      </Drawer>
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'plan'}?`}
        message="The plan will be removed from the wizard. Existing quotes and bookings keep their frozen snapshots, so history is safe."
        confirmLabel="Delete plan"
        danger
        confirming={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting._id)}
      />
    </div>
  );
}
