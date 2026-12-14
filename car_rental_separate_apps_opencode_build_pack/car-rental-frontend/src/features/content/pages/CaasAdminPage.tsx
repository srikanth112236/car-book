import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { adminContentApi } from '../api/content.api';
import type { CaasPlan } from '../types';

interface PlanForm {
  name: string;
  slug: string;
  description: string;
  monthlyPrice: string;
  termMonths: string;
  kmPerMonth: string;
  deposit: string;
  features: string;
  vehicleClass: string;
  badge: string;
  order: string;
  featured: boolean;
  active: boolean;
}

const EMPTY: PlanForm = {
  name: '',
  slug: '',
  description: '',
  monthlyPrice: '24999',
  termMonths: '12',
  kmPerMonth: '1000',
  deposit: '25000',
  features: '',
  vehicleClass: 'Car',
  badge: '',
  order: '0',
  featured: false,
  active: true,
};

function toForm(plan?: CaasPlan | null): PlanForm {
  if (!plan) return EMPTY;
  return {
    name: plan.name ?? '',
    slug: plan.slug ?? '',
    description: plan.description ?? '',
    monthlyPrice: String(plan.monthlyPrice ?? 0),
    termMonths: String(plan.termMonths ?? 12),
    kmPerMonth: String(plan.kmPerMonth ?? 1000),
    deposit: String(plan.deposit ?? 0),
    features: (plan.features ?? []).join('\n'),
    vehicleClass: plan.vehicleClass ?? 'Car',
    badge: plan.badge ?? '',
    order: String(plan.order ?? 0),
    featured: Boolean(plan.featured),
    active: plan.active !== false,
  };
}

function payload(form: PlanForm) {
  return {
    name: form.name.trim(),
    ...(form.slug.trim() ? { slug: form.slug.trim() } : {}),
    description: form.description.trim(),
    monthlyPrice: Number(form.monthlyPrice) || 0,
    termMonths: Number(form.termMonths) || 12,
    kmPerMonth: Number(form.kmPerMonth) || 1000,
    deposit: Number(form.deposit) || 0,
    features: form.features.split('\n').map((item) => item.trim()).filter(Boolean),
    vehicleClass: form.vehicleClass.trim() || 'Car',
    badge: form.badge.trim() || undefined,
    order: Number(form.order) || 0,
    featured: form.featured,
    active: form.active,
  };
}

export function CaasAdminPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<CaasPlan | null | undefined>(undefined);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-content', 'caas-plans'],
    queryFn: () => adminContentApi.listCaasPlans(),
  });

  const plans = data?.data ?? [];
  const invalidate = () => qc.invalidateQueries({ queryKey: ['admin-content', 'caas-plans'] });

  const save = useMutation({
    mutationFn: (input: { id?: string; values: PlanForm }) =>
      input.id
        ? adminContentApi.updateCaasPlan(input.id, payload(input.values))
        : adminContentApi.createCaasPlan(payload(input.values)),
    onSuccess: async () => {
      toast('CaaS plan saved', 'ok');
      await invalidate();
      setEditing(undefined);
    },
    onError: (error: unknown) =>
      toast(error instanceof Error ? error.message : 'Could not save the plan', 'danger'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => adminContentApi.deleteCaasPlan(id),
    onSuccess: async () => {
      toast('CaaS plan deleted', 'ok');
      await invalidate();
    },
    onError: (error: unknown) =>
      toast(error instanceof Error ? error.message : 'Could not delete the plan', 'danger'),
  });

  const toggle = useMutation({
    mutationFn: (plan: CaasPlan) => adminContentApi.updateCaasPlan(plan._id, { active: !plan.active }),
    onSuccess: async () => {
      toast('Plan visibility updated', 'ok');
      await invalidate();
    },
    onError: (error: unknown) =>
      toast(error instanceof Error ? error.message : 'Could not update the plan', 'danger'),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Website · CaaS plans"
        description="Manage the monthly Car-as-a-Service plans shown on /caas."
        actions={<Button onClick={() => setEditing(null)}>+ New CaaS plan</Button>}
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {isLoading && (
          <Card className="p-6 text-sm text-slate-500 md:col-span-2 xl:col-span-3">
            Loading CaaS plans…
          </Card>
        )}
        {!isLoading && plans.length === 0 && (
          <Card className="p-8 text-center md:col-span-2 xl:col-span-3">
            <p className="font-semibold text-slate-800">No CaaS plans yet.</p>
            <p className="mt-1 text-sm text-slate-500">Create the first monthly plan for the public CaaS page.</p>
          </Card>
        )}
        {plans.map((plan) => (
          <Card key={plan._id} className={`p-5 ${plan.featured ? 'border-amber-300' : ''}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                  {plan.badge || plan.vehicleClass}
                </p>
                <h3 className="mt-1 text-lg font-bold text-slate-900">{plan.name}</h3>
              </div>
              <Badge tone={plan.active ? 'ok' : 'neutral'}>{plan.active ? 'Live' : 'Hidden'}</Badge>
            </div>
            <p className="mt-3 text-2xl font-black tracking-tight text-slate-900">
              ₹{plan.monthlyPrice.toLocaleString('en-IN')}
              <span className="ml-1 text-xs font-semibold text-slate-400">/ month</span>
            </p>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">{plan.description}</p>
            <p className="mt-2 text-xs font-semibold text-slate-500">
              {plan.termMonths} months · {plan.kmPerMonth.toLocaleString('en-IN')} km/month · deposit ₹
              {plan.deposit.toLocaleString('en-IN')}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <Button size="sm" variant="secondary" onClick={() => setEditing(plan)}>
                Edit
              </Button>
              <Button size="sm" variant="ghost" loading={toggle.isPending} onClick={() => toggle.mutate(plan)}>
                {plan.active ? 'Hide' : 'Publish'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-danger"
                onClick={() => {
                  if (window.confirm(`Delete the “${plan.name}” CaaS plan?`)) remove.mutate(plan._id);
                }}
              >
                Delete
              </Button>
              <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Order {plan.order}
              </span>
            </div>
          </Card>
        ))}
      </div>

      {editing !== undefined && (
        <CaasPlanEditor
          key={editing?._id ?? 'new'}
          plan={editing}
          saving={save.isPending}
          onClose={() => setEditing(undefined)}
          onSave={(values) => save.mutate({ id: editing?._id, values })}
        />
      )}
    </div>
  );
}

function CaasPlanEditor({
  plan,
  saving,
  onClose,
  onSave,
}: {
  plan: CaasPlan | null;
  saving: boolean;
  onClose: () => void;
  onSave: (values: PlanForm) => void;
}) {
  const [form, setForm] = useState<PlanForm>(() => toForm(plan));
  const set = <K extends keyof PlanForm>(key: K, value: PlanForm[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="fixed inset-0 z-[100] overflow-y-auto bg-slate-900/55 p-3 backdrop-blur-sm sm:p-6">
      <div className="mx-auto max-w-3xl rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
              {plan ? 'Edit CaaS plan' : 'New CaaS plan'}
            </p>
            <h2 className="text-lg font-bold text-slate-900">{form.name || 'Untitled plan'}</h2>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              loading={saving}
              disabled={!form.name.trim() || !form.description.trim()}
              onClick={() => onSave(form)}
            >
              Save plan
            </Button>
          </div>
        </div>

        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Name *</span>
            <Input value={form.name} onChange={(event) => set('name', event.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Slug</span>
            <Input value={form.slug} onChange={(event) => set('slug', event.target.value)} placeholder="auto-generated" />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Description *</span>
            <Textarea
              rows={2}
              value={form.description}
              onChange={(event) => set('description', event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Monthly price (₹)</span>
            <Input
              type="number"
              min={0}
              value={form.monthlyPrice}
              onChange={(event) => set('monthlyPrice', event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Term (months)</span>
            <Input
              type="number"
              min={1}
              value={form.termMonths}
              onChange={(event) => set('termMonths', event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">KM / month</span>
            <Input
              type="number"
              min={100}
              value={form.kmPerMonth}
              onChange={(event) => set('kmPerMonth', event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Deposit (₹)</span>
            <Input
              type="number"
              min={0}
              value={form.deposit}
              onChange={(event) => set('deposit', event.target.value)}
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">
              Features (one per line)
            </span>
            <Textarea
              rows={6}
              value={form.features}
              onChange={(event) => set('features', event.target.value)}
              placeholder={'Insurance & servicing\nOne monthly model swap\nDoorstep delivery'}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Vehicle class</span>
            <Input
              value={form.vehicleClass}
              onChange={(event) => set('vehicleClass', event.target.value)}
              placeholder="Car"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Badge</span>
            <Input value={form.badge} onChange={(event) => set('badge', event.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">Display order</span>
            <Input
              type="number"
              value={form.order}
              onChange={(event) => set('order', event.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={form.featured}
              onChange={(event) => set('featured', event.target.checked)}
            />
            Highlight this plan
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(event) => set('active', event.target.checked)}
            />
            Show on the public CaaS page
          </label>
        </div>
      </div>
    </div>
  );
}
