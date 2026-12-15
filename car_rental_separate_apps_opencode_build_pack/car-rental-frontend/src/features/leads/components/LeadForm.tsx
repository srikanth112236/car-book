import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@/lib/zod-resolver';
import { useSaveLead } from '@/features/leads/hooks/useLeads';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { PhoneInput } from '@/shared/components/ui/PhoneInput';
import { Select } from '@/shared/components/ui/Select';
import { DatePicker } from '@/shared/components/ui/DatePicker';
import { Textarea } from '@/shared/components/ui/Textarea';
import { phoneSchema, emailRegex, optionalNumber } from '@/shared/utils/validation';
import { useBranchStore } from '@/app/branch-store';
import type { Lead } from '@/features/leads/types';

const schema = z.object({
  name: z.string().min(1, 'Name is required'),
  phone: phoneSchema,
  email: z
    .string()
    .optional()
    .refine((val) => !val || emailRegex.test(val), { message: 'Enter a valid email' }),
  branchId: z.string().optional(),
  source: z.string().optional(),
  pickup: z.string().optional(),
  drop: z.string().optional(),
  travelDate: z.string().optional(),
  // Phase 5 harden: pax 1–30. Blank optional input is omitted, not coerced to 0.
  passengers: optionalNumber(z.coerce.number().min(1, 'Passengers must be ≥ 1').max(30, 'Passengers must be ≤ 30')),
  vehicleCategory: z.string().optional(),
  tripType: z.string().optional(),
  estimatedValue: optionalNumber(z.coerce.number().min(0, 'Estimated value cannot be negative')),
  priority: z.string().optional(),
  notes: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

export function LeadForm({ lead, onDone }: { lead?: Lead; onDone: () => void }) {
  const { mutate, isPending } = useSaveLead(onDone);
  const { branches, activeBranchId } = useBranchStore();
  const availableBranches = branches.filter((b) => b.id !== 'all');

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, touchedFields },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: lead?.name ?? '',
      phone: lead?.phone ?? '+91 ',
      email: lead?.email ?? '',
      branchId: lead?.branchId ?? (activeBranchId !== 'all' ? activeBranchId : availableBranches[0]?.id ?? ''),
      source: lead?.source ?? 'manual',
      pickup: lead?.pickup ?? '',
      drop: lead?.drop ?? '',
      travelDate: lead?.travelDate ? lead.travelDate.slice(0, 10) : '',
      passengers: lead?.passengers,
      vehicleCategory: lead?.vehicleCategory ?? '',
      tripType: lead?.tripType ?? '',
      estimatedValue: lead?.estimatedValue,
      priority: lead?.priority ?? 'medium',
      notes: lead?.notes ?? '',
    },
  });

  return (
    <form
      onSubmit={handleSubmit((v) =>
        mutate({
          id: lead?._id,
          input: {
            ...v,
            branchId: v.branchId && v.branchId !== 'all' ? v.branchId : (activeBranchId !== 'all' ? activeBranchId : undefined),
            email: v.email || undefined,
            travelDate: v.travelDate || undefined,
            passengers: v.passengers || undefined,
            estimatedValue: v.estimatedValue || undefined,
          },
        }),
      )}
      className="space-y-4"
      noValidate
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="ld-name" className="field-label">Name *</label>
          <Input
            id="ld-name"
            error={errors.name?.message}
            success={touchedFields.name && !errors.name ? true : undefined}
            {...register('name')}
          />
        </div>
        <div>
          <label htmlFor="ld-phone" className="field-label">Phone (+91) *</label>
          <Controller
            name="phone"
            control={control}
            render={({ field }) => (
              <PhoneInput
                id="ld-phone"
                value={field.value}
                onChange={field.onChange}
                error={errors.phone?.message}
                success={touchedFields.phone && !errors.phone ? true : undefined}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="ld-email" className="field-label">Email</label>
          <Input
            id="ld-email"
            type="email"
            error={errors.email?.message}
            success={touchedFields.email && !errors.email ? true : undefined}
            {...register('email')}
          />
        </div>
        <div>
          <label htmlFor="ld-source" className="field-label">Source</label>
          <Controller
            name="source"
            control={control}
            render={({ field }) => (
              <Select
                id="ld-source"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={['manual', 'phone', 'website form', 'WhatsApp', 'referral', 'other'].map((s) => ({ value: s, label: s }))}
              />
            )}
          />
        </div>
        {availableBranches.length > 0 && (
          <div>
            <label htmlFor="ld-branch" className="field-label">Branch / Location</label>
            <Controller
              name="branchId"
              control={control}
              render={({ field }) => (
                <Select
                  id="ld-branch"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  options={availableBranches.map((b) => ({ value: b.id, label: b.name }))}
                />
              )}
            />
          </div>
        )}
        <div>
          <label htmlFor="ld-pickup" className="field-label">Pickup</label>
          <Input id="ld-pickup" {...register('pickup')} />
        </div>
        <div>
          <label htmlFor="ld-drop" className="field-label">Drop</label>
          <Input id="ld-drop" {...register('drop')} />
        </div>
        <div>
          <label htmlFor="ld-date" className="field-label">Travel date</label>
          <Controller
            name="travelDate"
            control={control}
            render={({ field }) => (
              <DatePicker id="ld-date" value={field.value ?? ''} onChange={field.onChange} />
            )}
          />
        </div>
        <div>
          <label htmlFor="ld-pax" className="field-label">Passengers</label>
          <Input id="ld-pax" type="number" min={1} error={errors.passengers?.message} {...register('passengers')} />
        </div>
        <div>
          <label htmlFor="ld-cat" className="field-label">Vehicle category</label>
          <Controller
            name="vehicleCategory"
            control={control}
            render={({ field }) => (
              <Select
                id="ld-cat"
                placeholder="Any"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={['Hatchback', 'Sedan', 'SUV', 'Luxury', 'Tempo', 'Bus'].map((s) => ({ value: s, label: s }))}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="ld-trip" className="field-label">Trip type</label>
          <Controller
            name="tripType"
            control={control}
            render={({ field }) => (
              <Select
                id="ld-trip"
                placeholder="Any"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={['one-way', 'round-trip', 'local', 'hourly', 'outstation', 'airport'].map((s) => ({ value: s, label: s }))}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="ld-value" className="field-label">Estimated value (₹)</label>
          <Input id="ld-value" type="number" min={0} {...register('estimatedValue')} />
        </div>
        <div>
          <label htmlFor="ld-priority" className="field-label">Priority</label>
          <Controller
            name="priority"
            control={control}
            render={({ field }) => (
              <Select
                id="ld-priority"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={['low', 'medium', 'high', 'urgent'].map((s) => ({ value: s, label: s }))}
              />
            )}
          />
        </div>
      </div>
      <div>
        <label htmlFor="ld-notes" className="field-label">Notes</label>
        <Textarea id="ld-notes" {...register('notes')} />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={isPending}>
          {lead ? 'Save changes' : 'Create lead'}
        </Button>
      </div>
    </form>
  );
}
