import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useDiscounts, useSaveDiscount, useToggleDiscount } from '@/features/finance/hooks/useFinance';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { DatePicker } from '@/shared/components/ui/DatePicker';
import { Badge } from '@/shared/components/ui/Badge';
import { Switch } from '@/shared/components/ui/Switch';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useBranchStore } from '@/app/branch-store';

const schema = z
  .object({
    code: z.string().min(1, 'Code is required').max(32, 'Code too long'),
    kind: z.enum(['fixed', 'percentage']),
    value: z.coerce.number().min(0.01, 'Value must be greater than 0'),
    minAmount: z.coerce.number().min(0).optional(),
    maxDiscount: z.coerce.number().min(0).optional(),
    usageLimit: z.coerce.number().min(1).optional(),
    perCustomerLimit: z.coerce.number().min(1).optional(),
    validFrom: z.string().optional(),
    validTo: z.string().optional(),
  })
  .refine((d) => d.kind !== 'percentage' || d.value <= 100, {
    message: 'Percentage discount cannot exceed 100%',
    path: ['value'],
  });

export function DiscountsPage() {
  const can = useCan();
  const [creating, setCreating] = useState(false);
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useDiscounts();
  const { mutate: save, isPending: saving } = useSaveDiscount(() => setCreating(false));
  const { mutate: toggle } = useToggleDiscount();

  const filteredDiscounts = useMemo(() => {
    const rawList = (data ?? []) as any[];

    if (activeBranchId === 'all') return rawList;
    return rawList.filter((d: any) => {
      if (d.branchId) return d.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (d.city) return d.city.toLowerCase().includes(activeCity.toLowerCase()) || activeBranchName.toLowerCase().includes(d.city.toLowerCase());
      return true;
    });
  }, [data, activeBranchId, activeBranchName, activeCity]);

  if (!can('discounts.manage')) return <AccessDenied permission="discounts.manage" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Discounts & Coupons"
        description={`Coupons validated server-side at quote time. Generic codes also apply to subscription first cycles — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            <Button onClick={() => setCreating(true)}>New coupon</Button>
          </div>
        }
      />
      {filteredDiscounts.length === 0 ? (
        <EmptyState title="No coupons created yet" description="Click 'New coupon' to create SAVE10-style promotional codes for your business." />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredDiscounts.map((d: any) => (
            <Card key={d._id} className="p-4">
              <div className="flex items-center justify-between gap-2">
                <CardTitle><code className="font-mono text-teal-700">{d.code}</code></CardTitle>
                <Switch
                  checked={d.active}
                  onCheckedChange={(v) => toggle({ id: d._id, active: v })}
                  label={`Toggle ${d.code}`}
                />
              </div>
              <dl className="mt-3 space-y-1.5 text-sm">
                <div className="flex justify-between"><dt className="text-slate-500">Value</dt><dd className="font-bold">{d.kind === 'percentage' ? `${d.value}%` : `₹${d.value}`}</dd></div>
                {d.maxDiscount ? <div className="flex justify-between"><dt className="text-slate-500">Capped at</dt><dd>₹{d.maxDiscount}</dd></div> : null}
                {d.minAmount ? <div className="flex justify-between"><dt className="text-slate-500">Min bill</dt><dd>₹{d.minAmount}</dd></div> : null}
                <div className="flex justify-between"><dt className="text-slate-500">Usage</dt><dd>{d.usedCount ?? 0}{d.usageLimit ? ` / ${d.usageLimit}` : ' · unlimited'}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Valid</dt><dd>{d.validFrom || d.validTo ? `${d.validFrom ? new Date(d.validFrom).toLocaleDateString() : '…'} → ${d.validTo ? new Date(d.validTo).toLocaleDateString() : '…'}` : 'Always'}</dd></div>
              </dl>
              {!d.active && <p className="mt-2"><Badge tone="neutral">Disabled</Badge></p>}
            </Card>
          ))}
        </div>
      )}
      <Drawer open={creating} onClose={() => setCreating(false)} title="New coupon">
        <DiscountForm onSave={(v) => save({ ...v, code: v.code.toUpperCase() })} saving={saving} />
      </Drawer>
    </div>
  );
}

function DiscountForm({ onSave, saving }: { onSave: (v: z.infer<typeof schema>) => void; saving: boolean }) {
  const { register, control, handleSubmit, formState: { errors } } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { kind: 'percentage' },
  });
  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4" noValidate>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="dc-code" className="field-label">Code *</label>
          <Input id="dc-code" placeholder="SAVE10" error={errors.code?.message} {...register('code')} className="uppercase" />
        </div>
        <div>
          <label htmlFor="dc-kind" className="field-label">Kind</label>
          <Controller
            name="kind"
            control={control}
            render={({ field }) => (
              <Select id="dc-kind" value={field.value ?? ''} onChange={field.onChange} options={[{ value: 'percentage', label: '%' }, { value: 'fixed', label: '₹ flat' }]} />
            )}
          />
        </div>
        <div>
          <label htmlFor="dc-value" className="field-label">Value *</label>
          <Input id="dc-value" type="number" min={0} error={errors.value?.message} {...register('value')} />
        </div>
        <div>
          <label htmlFor="dc-max" className="field-label">Max discount (₹)</label>
          <Input id="dc-max" type="number" min={0} {...register('maxDiscount')} />
        </div>
        <div>
          <label htmlFor="dc-min" className="field-label">Min bill (₹)</label>
          <Input id="dc-min" type="number" min={0} {...register('minAmount')} />
        </div>
        <div>
          <label htmlFor="dc-limit" className="field-label">Usage limit</label>
          <Input id="dc-limit" type="number" min={1} {...register('usageLimit')} />
        </div>
        <div>
          <label htmlFor="dc-from" className="field-label">Valid from</label>
          <Controller name="validFrom" control={control} render={({ field }) => <DatePicker id="dc-from" value={field.value ?? ''} onChange={field.onChange} />} />
        </div>
        <div>
          <label htmlFor="dc-to" className="field-label">Valid to</label>
          <Controller name="validTo" control={control} render={({ field }) => <DatePicker id="dc-to" value={field.value ?? ''} onChange={field.onChange} />} />
        </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" loading={saving}>Create coupon</Button>
      </div>
    </form>
  );
}
