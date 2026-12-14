import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, Star, Trash2 } from 'lucide-react';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { useAllVehicles } from '@/features/fleet/hooks/useFleet';
import { FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Modal } from '@/shared/components/ui/Modal';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Badge } from '@/shared/components/ui/Badge';
import { ConfirmDanger, StatusPill } from '@/shared/components/patterns';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';

export type FeatureGroupCategory = 'Safety' | 'Comfort' | 'Technology' | 'Performance' | 'Accessibility';

export interface VehicleFeatureItem {
  id: string;
  name: string;
  code: string;
  category: FeatureGroupCategory;
  description: string;
  isPopular?: boolean;
  status: 'Active' | 'Inactive';
}

const CATEGORIES: FeatureGroupCategory[] = [
  'Safety',
  'Technology',
  'Comfort',
  'Performance',
  'Accessibility',
];

function toFeature(row: any): VehicleFeatureItem {
  return {
    id: String(row._id ?? row.id),
    name: row.name,
    code: row.code || row.name.slice(0, 8).toUpperCase(),
    category: (row.category || 'Technology') as FeatureGroupCategory,
    description: row.description || '',
    isPopular: Boolean(row.isPopular),
    status: row.status === 'Inactive' ? 'Inactive' : 'Active',
  };
}

function categoryTone(category: FeatureGroupCategory): 'info' | 'brand' | 'ok' | 'warn' | 'neutral' {
  if (category === 'Safety') return 'info';
  if (category === 'Technology') return 'brand';
  if (category === 'Comfort') return 'ok';
  if (category === 'Performance') return 'warn';
  return 'neutral';
}

export function FeaturesPage() {
  const can = useCan();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const vehiclesQuery = useAllVehicles(activeBranchId);
  const featuresQuery = useQuery({
    queryKey: ['vehicle-features', 'catalogue'],
    queryFn: () => api<any[]>('/vehicle-features'),
  });

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'All' | FeatureGroupCategory>('All');
  const [status, setStatus] = useState<'All' | 'Active' | 'Inactive'>('All');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<VehicleFeatureItem | null>(null);
  const [deleting, setDeleting] = useState<VehicleFeatureItem | null>(null);
  const [name, setName] = useState('');
  const [formCategory, setFormCategory] = useState<FeatureGroupCategory>('Technology');
  const [formStatus, setFormStatus] = useState<'Active' | 'Inactive'>('Active');
  const [description, setDescription] = useState('');
  const [popular, setPopular] = useState(false);
  const [formError, setFormError] = useState('');

  const canManage = can('vehicles.manage');
  const features = useMemo(() => (featuresQuery.data ?? []).map(toFeature), [featuresQuery.data]);
  const vehicles = useMemo(() => {
    const rows = vehiclesQuery.data?.data ?? [];
    return rows.filter((vehicle: any) => {
      if (activeBranchId === 'all') return true;
      if (vehicle.branchId) return vehicle.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (vehicle.city) return vehicle.city.toLowerCase() === activeCity.toLowerCase();
      return false;
    });
  }, [activeBranchId, activeCity, vehiclesQuery.data]);

  const usage = useMemo(() => {
    const map = new Map<string, number>();
    for (const vehicle of vehicles as any[]) {
      for (const raw of vehicle.featureIds ?? []) {
        const value = String(raw).toLowerCase();
        const match = features.find(
          (feature) =>
            feature.id === raw ||
            feature.name.toLowerCase() === value ||
            feature.code.toLowerCase() === value,
        );
        const key = match?.id || String(raw);
        map.set(key, (map.get(key) ?? 0) + 1);
      }
    }
    return map;
  }, [features, vehicles]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return features
      .filter((feature) => category === 'All' || feature.category === category)
      .filter((feature) => status === 'All' || feature.status === status)
      .filter((feature) => {
        if (!term) return true;
        return [feature.name, feature.code, feature.description, feature.category]
          .join(' ')
          .toLowerCase()
          .includes(term);
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'Active' ? -1 : 1;
        if (Boolean(a.isPopular) !== Boolean(b.isPopular)) return a.isPopular ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [category, features, search, status]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const derivedCode =
        name
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 24) || 'FEATURE';
      const payload = {
        name: name.trim(),
        code: editing?.code || derivedCode,
        category: formCategory,
        description: description.trim(),
        isPopular: popular,
        status: formStatus,
      };
      return editing
        ? api(`/vehicle-features/${editing.id}`, { method: 'PATCH', body: payload })
        : api('/vehicle-features', { method: 'POST', body: payload });
    },
    onSuccess: async () => {
      toast(editing ? 'Feature updated.' : 'Feature added to the catalogue.', 'ok');
      setFormOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['vehicle-features'] });
    },
    onError: (error: any) => setFormError(error?.message || 'The feature could not be saved.'),
  });

  const deleteMutation = useMutation({
    mutationFn: (feature: VehicleFeatureItem) =>
      api(`/vehicle-features/${feature.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast('Feature removed from the catalogue.', 'ok');
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: ['vehicle-features'] });
    },
    onError: (error: any) => toast(error?.message || 'The feature could not be removed.', 'danger'),
  });

  if (!can('vehicles.view')) return <AccessDenied permission="vehicles.view" />;
  if (vehiclesQuery.isLoading || featuresQuery.isLoading) {
    return <Skeleton className="h-48 w-full" />;
  }
  if (vehiclesQuery.error) {
    return <ErrorState error={vehiclesQuery.error} onRetry={() => void vehiclesQuery.refetch()} />;
  }
  if (featuresQuery.error) {
    return <ErrorState error={featuresQuery.error} onRetry={() => void featuresQuery.refetch()} />;
  }

  const openCreate = () => {
    setEditing(null);
    setName('');
    setFormCategory('Technology');
    setFormStatus('Active');
    setDescription('');
    setPopular(false);
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = (feature: VehicleFeatureItem) => {
    setEditing(feature);
    setName(feature.name);
    setFormCategory(feature.category);
    setFormStatus(feature.status);
    setDescription(feature.description);
    setPopular(Boolean(feature.isPopular));
    setFormError('');
    setFormOpen(true);
  };

  const save = () => {
    setFormError('');
    if (!name.trim()) return setFormError('Enter the feature name.');
    if (!description.trim()) return setFormError('Add a short description staff can understand.');
    saveMutation.mutate();
  };

  const activeCount = features.filter((feature) => feature.status === 'Active').length;
  const popularCount = features.filter((feature) => feature.isPopular).length;

  return (
    <div className="space-y-4">
      <FleetPageHeader
        title="Vehicle features"
        description={`The extras available on vehicles in ${activeBranchName}.`}
        help={{
          title: 'Vehicle features — how this catalogue works',
          intro:
            'A short, shared list of extras such as air conditioning, GPS or a child seat. Tick them on a vehicle so staff and quotes use the same names.',
          sections: [
            {
              heading: 'Where they appear',
              body: 'On vehicle records, quotes and booking pages. Only active features are shown when a vehicle is edited.',
            },
            {
              heading: 'Coverage',
              body: 'The coverage column shows how many vehicles in this branch have the feature attached.',
            },
            {
              heading: 'Keep it small',
              body: 'Add only features customers actually ask about. Grouping and a short description make the list easier to scan.',
            },
          ],
        }}
        actions={
          canManage ? (
            <Button onClick={openCreate} className="gap-2">
              <Plus className="h-4 w-4" />
              Add feature
            </Button>
          ) : null
        }
      />

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, code or description"
              leftIcon={<Search className="h-4 w-4 text-ink-mute" />}
              aria-label="Search vehicle features"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <div>
              <label className="sr-only" htmlFor="feature-category-filter">
                Category
              </label>
              <Select
                id="feature-category-filter"
                value={category}
                onChange={(value) => setCategory(value as typeof category)}
                options={[
                  { value: 'All', label: 'All categories' },
                  ...CATEGORIES.map((value) => ({ value, label: value })),
                ]}
              />
            </div>
            <div>
              <label className="sr-only" htmlFor="feature-status-filter">
                Status
              </label>
              <Select
                id="feature-status-filter"
                value={status}
                onChange={(value) => setStatus(value as typeof status)}
                options={[
                  { value: 'All', label: 'All statuses' },
                  { value: 'Active', label: 'Active' },
                  { value: 'Inactive', label: 'Inactive' },
                ]}
              />
            </div>
          </div>
          <div className="text-xs text-ink-mute">
            {filtered.length} of {features.length} · {activeCount} active · {popularCount} popular ·{' '}
            {vehicles.length} vehicles
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No features match"
              description={
                features.length === 0
                  ? 'Add the first feature to start building the catalogue.'
                  : 'Change the search or filters to see other features.'
              }
            />
          </div>
        ) : (
          <div>
            <div className="hidden grid-cols-[minmax(160px,1fr)_110px_110px_92px_80px] gap-3 border-b border-line bg-brand-50/40 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-ink-mute md:grid">
              <span>Feature</span>
              <span>Category</span>
              <span>Coverage</span>
              <span>Status</span>
              <span className="text-right">Actions</span>
            </div>
            <div className="divide-y divide-line">
              {filtered.map((feature) => {
                const count = usage.get(feature.id) ?? 0;
                const percent = vehicles.length ? Math.round((count / vehicles.length) * 100) : 0;
                return (
                  <div
                    key={feature.id}
                    className="grid gap-x-3 gap-y-2 px-4 py-3 text-sm hover:bg-brand-50/20 md:grid-cols-[minmax(160px,1fr)_110px_110px_92px_80px] md:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{feature.name}</span>
                        {feature.isPopular && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-warn">
                            <Star className="h-3 w-3" />
                            Popular
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-ink-mute">{feature.code}</span>
                      </div>
                      <p className="truncate text-xs text-ink-soft">{feature.description}</p>
                    </div>

                    <div className="min-w-0">
                      <Badge tone={categoryTone(feature.category)} className="max-w-full truncate text-[10px]">
                        {feature.category}
                      </Badge>
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-ink-soft">
                        <span>
                          {count} / {vehicles.length}
                        </span>
                        <span className="text-[10px] text-ink-mute">{percent}%</span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-brand-100">
                        <div className="h-full rounded-full bg-brand-600" style={{ width: `${percent}%` }} />
                      </div>
                    </div>

                    <div className="whitespace-nowrap">
                      <StatusPill tone={feature.status === 'Active' ? 'ok' : 'neutral'} dot>
                        {feature.status}
                      </StatusPill>
                    </div>

                    <div className="flex items-center justify-end gap-1">
                      {canManage ? (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => openEdit(feature)}
                            className="h-8 w-8 px-0"
                            title="Edit feature"
                            aria-label={`Edit ${feature.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => setDeleting(feature)}
                            className="h-8 w-8 px-0"
                            title="Delete feature"
                            aria-label={`Delete ${feature.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      ) : (
                        <span className="text-[11px] text-ink-mute">Read only</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? 'Edit feature' : 'Add feature'}>
        <div className="space-y-4">
          <div>
            <label className="field-label" htmlFor="feature-name">
              Name
            </label>
            <Input
              id="feature-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Head-up display"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="feature-category">
                Category
              </label>
              <Select
                id="feature-category"
                value={formCategory}
                onChange={(value) => setFormCategory(value as FeatureGroupCategory)}
                options={CATEGORIES.map((value) => ({ value, label: value }))}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="feature-status">
                Status
              </label>
              <Select
                id="feature-status"
                value={formStatus}
                onChange={(value) => setFormStatus(value as 'Active' | 'Inactive')}
                options={[
                  { value: 'Active', label: 'Active' },
                  { value: 'Inactive', label: 'Inactive' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="field-label" htmlFor="feature-description">
              Description
            </label>
            <Textarea
              id="feature-description"
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What the customer gets, in one short sentence."
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-soft">
            <input
              type="checkbox"
              checked={popular}
              onChange={(event) => setPopular(event.target.checked)}
              className="h-4 w-4 rounded border-line text-brand-600 focus:ring-brand-500"
            />
            Mark as popular so it appears first in the catalogue.
          </label>
          {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saveMutation.isPending}>
              Cancel
            </Button>
            <Button onClick={save} loading={saveMutation.isPending}>
              {editing ? 'Save changes' : 'Add feature'}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDanger
        open={Boolean(deleting)}
        title="Delete this feature"
        description={
          <span>
            Remove <strong>{deleting?.name}</strong> from the catalogue? Vehicles already using it will keep the stored
            value until they are edited.
          </span>
        }
        confirmLabel="Delete feature"
        busy={deleteMutation.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) deleteMutation.mutate(deleting);
        }}
      />
    </div>
  );
}
