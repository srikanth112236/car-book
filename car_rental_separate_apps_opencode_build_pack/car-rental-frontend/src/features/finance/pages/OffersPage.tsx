import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useOffers, useOfferStatus, useSaveOffer } from '@/features/finance/hooks/useFinance';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Select } from '@/shared/components/ui/Select';
import { DatePicker } from '@/shared/components/ui/DatePicker';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useBranchStore } from '@/app/branch-store';

const schema = z.object({
  title: z.string().min(1, 'Title is required'),
  description: z.string().optional(),
  discountType: z.string().optional(),
  discountValue: z.coerce.number().optional(),
  minBill: z.coerce.number().optional(),
  validFrom: z.string().optional(),
  validTo: z.string().optional(),
});

export function OffersPage() {
  const can = useCan();
  const [creating, setCreating] = useState(false);
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useOffers();
  const { mutate: save, isPending: saving } = useSaveOffer(() => setCreating(false));
  const { mutate: setStatus } = useOfferStatus();

  const filteredOffers = useMemo(() => {
    const rawList = (data ?? []) as any[];

    if (activeBranchId === 'all') return rawList;
    return rawList.filter((o: any) => {
      if (o.branchId) return o.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (o.city) return o.city.toLowerCase().includes(activeCity.toLowerCase()) || activeBranchName.toLowerCase().includes(o.city.toLowerCase());
      return true;
    });
  }, [data, activeBranchId, activeBranchName, activeCity]);

  if (!can('offers.manage')) return <AccessDenied permission="offers.manage" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Marketing Offers & Promotional Banners"
        description={`Promotions displayed on customer portal homepage — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            <Button onClick={() => setCreating(true)}>New offer</Button>
          </div>
        }
      />
      {filteredOffers.length === 0 ? (
        <EmptyState title="No offers created yet" description="Click 'New offer' to create marketing banners & deals for your customer portal." />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredOffers.map((o: any) => (
            <Card key={o._id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <CardTitle>{o.title}</CardTitle>
                <StatusBadge status={o.status ?? 'active'} />
              </div>
              {o.description && <CardDescription className="mt-1 text-xs">{o.description}</CardDescription>}
              <div className="mt-3 flex items-center justify-between text-xs border-t pt-2">
                <span className="text-slate-500">
                  {o.validFrom || o.validTo ? `${o.validFrom ? new Date(o.validFrom).toLocaleDateString() : '…'} → ${o.validTo ? new Date(o.validTo).toLocaleDateString() : '…'}` : 'Always active'}
                </span>
                <div className="flex items-center gap-1">
                  {o.status === 'active' ? (
                    <Button variant="secondary" size="sm" onClick={() => setStatus({ id: o._id, status: 'paused' })}>
                      Pause
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => setStatus({ id: o._id, status: 'active' })}>
                      Activate
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Drawer open={creating} onClose={() => setCreating(false)} title="New offer">
        <OfferForm onSave={(v) => save(v)} saving={saving} />
      </Drawer>
    </div>
  );
}

function OfferForm({ onSave, saving }: { onSave: (v: z.infer<typeof schema>) => void; saving: boolean }) {
  const { register, control, handleSubmit, formState: { errors } } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
  });
  return (
    <form onSubmit={handleSubmit(onSave)} className="space-y-4" noValidate>
      <div>
        <label htmlFor="of-title" className="field-label">Title *</label>
        <Input id="of-title" placeholder="Festive Season Offer" error={errors.title?.message} {...register('title')} />
      </div>
      <div>
        <label htmlFor="of-desc" className="field-label">Description</label>
        <Textarea id="of-desc" placeholder="Details of the offer..." {...register('description')} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="of-from" className="field-label">Valid from</label>
          <Controller name="validFrom" control={control} render={({ field }) => <DatePicker id="of-from" value={field.value ?? ''} onChange={field.onChange} />} />
        </div>
        <div>
          <label htmlFor="of-to" className="field-label">Valid to</label>
          <Controller name="validTo" control={control} render={({ field }) => <DatePicker id="of-to" value={field.value ?? ''} onChange={field.onChange} />} />
        </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" loading={saving}>Create offer</Button>
      </div>
    </form>
  );
}
