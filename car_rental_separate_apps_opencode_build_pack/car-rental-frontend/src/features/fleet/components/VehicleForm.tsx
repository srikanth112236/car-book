import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useCreateVehicle } from '@/features/fleet/hooks/useFleet';
import { VEHICLE_FEATURES } from '@/features/fleet/types';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Textarea } from '@/shared/components/ui/Textarea';

const schema = z.object({
  registrationNumber: z.string().min(1, 'Registration is required'),
  make: z.string().optional(),
  model: z.string().optional(),
  // Phase 5 harden: model year 2000–2030.
  year: z.coerce.number().min(2000, 'Year must be ≥ 2000').max(2030, 'Year must be ≤ 2030').optional(),
  color: z.string().optional(),
  fuelType: z.string().optional(),
  transmission: z.string().optional(),
  // Phase 5 harden: seats 1–60.
  seats: z.coerce.number().min(1, 'Seats must be ≥ 1').max(60, 'Seats must be ≤ 60').optional(),
  categoryId: z.string().optional(),
  // Phase 5 harden: odometer never negative.
  currentKm: z.coerce.number().min(0, 'KM cannot be negative').optional(),
  notes: z.string().optional(),
  featureIds: z.array(z.string()).default([]),
});

type FormValues = z.infer<typeof schema>;

const CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Luxury', 'Tempo', 'Bus'];

export function VehicleForm({ onDone }: { onDone: () => void }) {
  const { mutate, isPending } = useCreateVehicle(onDone);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  return (
    <form
      onSubmit={handleSubmit((v) =>
        mutate({
          registrationNumber: v.registrationNumber.toUpperCase(),
          make: v.make || undefined,
          model: v.model || undefined,
          year: v.year || undefined,
          color: v.color || undefined,
          fuelType: v.fuelType || undefined,
          transmission: v.transmission || undefined,
          seats: v.seats || undefined,
          categoryId: v.categoryId || undefined,
          currentKm: v.currentKm || undefined,
          notes: v.notes || undefined,
          featureIds: v.featureIds,
        }),
      )}
      className="space-y-4"
      noValidate
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="vh-reg" className="field-label">Registration *</label>
          <Input id="vh-reg" placeholder="TS09AB1234" error={errors.registrationNumber?.message} {...register('registrationNumber')} />
        </div>
        <div>
          <label htmlFor="vh-cat" className="field-label">Category</label>
          <Controller
            name="categoryId"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-cat"
                placeholder="Select category"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="vh-make" className="field-label">Make</label>
          <Input id="vh-make" placeholder="Toyota" {...register('make')} />
        </div>
        <div>
          <label htmlFor="vh-model" className="field-label">Model</label>
          <Input id="vh-model" placeholder="Innova Crysta" {...register('model')} />
        </div>
        <div>
          <label htmlFor="vh-fuel" className="field-label">Fuel</label>
          <Controller
            name="fuelType"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-fuel"
                placeholder="Select fuel"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'].map((f) => ({ value: f, label: f }))}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="vh-trans" className="field-label">Transmission</label>
          <Controller
            name="transmission"
            control={control}
            render={({ field }) => (
              <Select
                id="vh-trans"
                placeholder="Select"
                value={field.value ?? ''}
                onChange={field.onChange}
                options={['Manual', 'Automatic'].map((t) => ({ value: t, label: t }))}
              />
            )}
          />
        </div>
        <div>
          <label htmlFor="vh-seats" className="field-label">Seats</label>
          <Input id="vh-seats" type="number" min={1} {...register('seats')} />
        </div>
        <div>
          <label htmlFor="vh-km" className="field-label">Current KM</label>
          <Input id="vh-km" type="number" min={0} {...register('currentKm')} />
        </div>
      </div>
      <fieldset>
        <legend className="field-label">Features</legend>
        <Controller
          name="featureIds"
          control={control}
          render={({ field }) => (
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {VEHICLE_FEATURES.map((f) => (
                <label key={f} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-ink-soft hover:bg-brand-50">
                  <Checkbox
                    checked={(field.value ?? []).includes(f)}
                    onChange={(e) => {
                      const cur = field.value ?? [];
                      field.onChange(e.target.checked ? [...cur, f] : cur.filter((x) => x !== f));
                    }}
                  />
                  {f}
                </label>
              ))}
            </div>
          )}
        />
      </fieldset>
      <div>
        <label htmlFor="vh-notes" className="field-label">Notes</label>
        <Textarea id="vh-notes" {...register('notes')} />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
        <Button type="submit" loading={isPending}>Add vehicle</Button>
      </div>
    </form>
  );
}
